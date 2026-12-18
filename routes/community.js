const express = require('express');
const rateLimit = require('express-rate-limit');
const {communityStmts:db, stmts} = require('../models/db');
const {authRequired, banCheck, adminRequired, getClientIp} = require('../middleware/auth');
const catalog = require('../models/catalog');
const router = express.Router();
const fail = (status, message) => Object.assign(new Error(message),{status,publicMessage:message});
const wrap = handler => (req,res,next) => Promise.resolve().then(()=>handler(req,res)).catch(next);
const row = (sql,params=[]) => db.query(sql,params)[0];
function text(value,min,max,label) { if(typeof value!=='string'||value.trim().length<min||value.trim().length>max)throw fail(400,`${label}需为 ${min}–${max} 个字符`); return value.trim(); }
function pick(value,allowed,label) { if(!allowed.includes(value))throw fail(400,`${label}无效`); return value; }
function pageOf(req) { const page=Number(req.query.page||1);if(!Number.isSafeInteger(page)||page<1||page>100000)throw fail(400,'页码无效');return page; }
function idOf(req) {const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)throw fail(400,'编号无效');return id;}
function isAdmin(req) {return stmts.findById(req.user.id)?.role==='admin';}
function own(req,record) {if(!record||(!isAdmin(req)&&record.user_id!==req.user.id))throw fail(404,'记录不存在');return record;}
function audit(req,action,detail) {db.execute('INSERT INTO activity_logs (user_id,action,detail,ip_address) VALUES (?,?,?,?)',[req.user.id,action,detail,getClientIp(req)]);}
function notify(userId,message,target,id) {db.insert('INSERT INTO player_notifications (user_id,message,target,target_id) VALUES (?,?,?,?)',[userId,message,target,id]);}
function listing(req,table,filter,params,fields='t.*') {
    const total=row(`SELECT COUNT(*) AS count FROM ${table} t WHERE ${filter}`,params).count;
    const pages=Math.max(1,Math.ceil(total/20)), page=Math.min(pageOf(req),pages);
    const items=db.query(`SELECT ${fields},u.username,u.nickname FROM ${table} t JOIN users u ON u.id=t.user_id WHERE ${filter} ORDER BY ${table==='support_tickets'?'t.updated_at DESC,t.id DESC':'t.id DESC'} LIMIT 20 OFFSET ?`,[...params,(page-1)*20]);
    return {items,total,page,pages,pageSize:20};
}
const writes=rateLimit({windowMs:15*60*1000,limit:50,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.user.id),message:{error:'提交过于频繁，请稍后再试'}});
router.use(authRequired,banCheck);
router.use((req,res,next)=>{res.set('Cache-Control','no-store');return req.method==='GET'?next():writes(req,res,next);});
router.get('/summary',wrap((req,res)=>{
    const userId=req.user.id;
    const pending=row("SELECT COUNT(*) AS count FROM resource_requests WHERE user_id=? AND status IN ('pending','approved')",[userId]).count;
    const tickets=row("SELECT COUNT(*) AS count FROM support_tickets WHERE user_id=? AND status IN ('open','in_progress')",[userId]).count;
    const unread=row('SELECT COUNT(*) AS count FROM player_notifications WHERE user_id=? AND is_read=0',[userId]).count;
    const favorites=row('SELECT COUNT(*) AS count FROM resource_favorites WHERE user_id=?',[userId]).count;
    const result={pending,tickets,unread,favorites};
    if(isAdmin(req))result.queue={requests:row("SELECT COUNT(*) AS count FROM resource_requests WHERE status='pending'").count,tickets:row("SELECT COUNT(*) AS count FROM support_tickets WHERE status IN ('open','in_progress')").count};
    res.json(result);
}));
router.get('/catalog',wrap(async(req,res)=>{
    const source=pick(req.query.source||'modrinth',['modrinth','hangar'],'资源来源');
    const query=req.query.q===undefined?'':text(req.query.q,0,100,'搜索词');
    const version=req.query.version?text(req.query.version,1,32,'游戏版本'):'';
    if(version&&!/^[a-zA-Z0-9._+-]+$/.test(version))throw fail(400,'游戏版本格式无效');
    const loader=req.query.loader?pick(req.query.loader,['forge','neoforge','fabric','quilt','paper','purpur','spigot','bukkit','folia'],'加载器'):'';
    res.json(await catalog.search({source,query,version,loader,kind:pick(req.query.kind||'mod',['mod','plugin'],'项目类型'),page:pageOf(req)}));
}));
router.get('/catalog/project',wrap(async(req,res)=>res.json({project:await catalog.project(req.query.source,req.query.id)})));
router.get('/favorites',wrap((req,res)=>res.json(listing(req,'resource_favorites','t.user_id=?',[req.user.id]))));
router.post('/favorites',wrap(async(req,res)=>{
    const p=await catalog.project(req.body.source,req.body.projectId);
    if(row('SELECT COUNT(*) AS count FROM resource_favorites WHERE user_id=?',[req.user.id]).count>=100)throw fail(400,'最多收藏 100 个项目');
    db.atomic(()=>db.execute('INSERT OR IGNORE INTO resource_favorites (user_id,source,project_id,title,project_url) VALUES (?,?,?,?,?)',[req.user.id,p.source,p.id,p.title,p.url]));
    res.status(201).json({message:'已收藏项目'});
}));
router.delete('/favorites/:id',wrap((req,res)=>{db.atomic(()=>db.execute('DELETE FROM resource_favorites WHERE id=? AND user_id=?',[idOf(req),req.user.id]));res.json({message:'已取消收藏'});}));
router.get('/requests',wrap((req,res)=>{
    const all=req.query.scope==='all';if(all&&!isAdmin(req))throw fail(403,'需要管理员权限');
    let filter=all?'1=1':'t.user_id=?',params=all?[]:[req.user.id];
    if(req.query.status){pick(req.query.status,['pending','approved','rejected','installed','cancelled'],'申请状态');filter+=' AND t.status=?';params.push(req.query.status);}
    res.json(listing(req,'resource_requests',filter,params));
}));
router.get('/requests/:id',wrap((req,res)=>{
    const request=own(req,row('SELECT * FROM resource_requests WHERE id=?',[idOf(req)]));
    const above=row('SELECT COUNT(*) AS count FROM resource_requests WHERE user_id=? AND id>?',[req.user.id,request.id]).count;
    res.json({request,page:Math.floor(above/20)+1});
}));
router.post('/requests',wrap(async(req,res)=>{
    const reason=text(req.body.reason,10,2000,'申请理由');
    const project=await catalog.project(req.body.source,req.body.projectId);
    const plugin=project.source==='hangar'||project.kind==='plugin'||project.loaders.some(loader=>['paper','purpur','spigot','bukkit','folia','velocity','waterfall'].includes(loader));
    // Plugin compatibility is reviewed by staff; ignore stale version fields from older clients.
    const version=plugin?'':text(req.body.gameVersion||'',0,32,'游戏版本');
    const loader=plugin?(project.loaders.includes('paper')?'paper':project.loaders[0]||''):(req.body.loader?pick(req.body.loader,['forge','neoforge','fabric','quilt'],'加载器'):'');
    if(version&&project.versions.length&&!project.versions.includes(version))throw fail(400,'项目未声明支持该游戏版本，请核对后再申请');
    if(loader&&project.loaders.length&&!project.loaders.includes(loader))throw fail(400,'项目未声明支持该加载器，请核对后再申请');
    const id=db.atomic(()=>{
        if(row("SELECT id FROM resource_requests WHERE user_id=? AND source=? AND project_id=? AND status IN ('pending','approved')",[req.user.id,project.source,project.id]))throw fail(409,'你已有该项目的待处理申请');
        if(row("SELECT COUNT(*) AS count FROM resource_requests WHERE user_id=? AND status IN ('pending','approved')",[req.user.id]).count>=20)throw fail(400,'请等待已有申请处理后再提交');
        const id=db.insert('INSERT INTO resource_requests (user_id,source,project_id,title,project_url,game_version,loader,reason) VALUES (?,?,?,?,?,?,?,?)',[req.user.id,project.source,project.id,project.title,project.url,version,loader,reason]);
        audit(req,'resource_request',`申请添加 ${project.title} #${id}`);return id;
    });
    res.status(201).json({id,message:'申请已提交，等待腐竹审核'});
}));
router.put('/requests/:id',wrap((req,res)=>{
    const id=idOf(req), request=own(req,row('SELECT * FROM resource_requests WHERE id=?',[id]));
    const admin=isAdmin(req),status=pick(req.body.status,admin?['pending','approved','rejected','installed','cancelled']:['cancelled'],'申请状态');
    const note=admin?text(req.body.note||'',status==='rejected'?2:0,2000,'处理说明'):'';
    if(!admin&&(request.user_id!==req.user.id||request.status!=='pending'))throw fail(400,'仅可撤回自己的待审核申请');
    const transitions={pending:['pending','approved','rejected','cancelled'],approved:['approved','installed','rejected','pending'],rejected:['rejected','pending'],installed:['installed'],cancelled:['cancelled']};
    if(!transitions[request.status].includes(status))throw fail(400,'当前申请状态不允许此操作；已添加或已撤回的申请不可重新审核');
    db.atomic(()=>{
        db.execute("UPDATE resource_requests SET status=?,admin_note=?,reviewer_id=?,updated_at=datetime('now','localtime') WHERE id=?",[status,note,admin?req.user.id:null,id]);
        audit(req,'resource_review',`申请 #${id} → ${status}`);
        if(admin&&request.user_id!==req.user.id)notify(request.user_id,`「${request.title}」申请有新进展，请查看处理说明。`,'requests',id);
    });
    res.json({message:admin?'申请状态已更新':'申请已撤回'});
}));
router.get('/tickets',wrap((req,res)=>{
    const all=req.query.scope==='all';if(all&&!isAdmin(req))throw fail(403,'需要管理员权限');
    let filter=all?'1=1':'t.user_id=?',params=all?[]:[req.user.id];
    if(req.query.status){pick(req.query.status,['open','in_progress','resolved','closed'],'工单状态');filter+=' AND t.status=?';params.push(req.query.status);}
    res.json(listing(req,'support_tickets',filter,params));
}));
router.post('/tickets',wrap((req,res)=>{
    const subject=text(req.body.subject,4,100,'工单标题'),body=text(req.body.body,10,5000,'问题描述');
    const category=pick(req.body.category,['game','account','bug','suggestion','other'],'问题分类');
    const id=db.atomic(()=>{
        if(row("SELECT COUNT(*) AS count FROM support_tickets WHERE user_id=? AND status IN ('open','in_progress')",[req.user.id]).count>=10)throw fail(400,'最多同时保留 10 个未结束工单');
        const id=db.insert('INSERT INTO support_tickets (user_id,subject,category) VALUES (?,?,?)',[req.user.id,subject,category]);
        db.insert('INSERT INTO ticket_messages (ticket_id,user_id,body) VALUES (?,?,?)',[id,req.user.id,body]);
        audit(req,'ticket_create',`创建工单 #${id}：${subject}`);return id;
    });
    res.status(201).json({id,message:'工单已提交'});
}));
router.get('/tickets/:id',wrap((req,res)=>{
    const ticket=own(req,row('SELECT t.*,u.username,u.nickname FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE t.id=?',[idOf(req)]));
    // Threads are paginated; default to the latest page while preserving chronological order.
    const total=row('SELECT COUNT(*) AS count FROM ticket_messages WHERE ticket_id=?',[ticket.id]).count,pages=Math.max(1,Math.ceil(total/20));
    const page=req.query.page?Math.min(pageOf(req),pages):pages;
    const messages=db.query('SELECT m.*,u.username,u.nickname FROM ticket_messages m JOIN users u ON u.id=m.user_id WHERE m.ticket_id=? ORDER BY m.id LIMIT 20 OFFSET ?',[ticket.id,(page-1)*20]);
    res.json({ticket,messages,page,pages,total,pageSize:20});
}));
router.post('/tickets/:id/messages',wrap((req,res)=>{
    const ticket=own(req,row('SELECT * FROM support_tickets WHERE id=?',[idOf(req)])),body=text(req.body.body,1,5000,'回复内容');
    if(ticket.status==='closed')throw fail(400,'工单已关闭，请重新打开后回复');
    db.atomic(()=>{
        const admin=isAdmin(req);
        db.insert('INSERT INTO ticket_messages (ticket_id,user_id,is_staff,body) VALUES (?,?,?,?)',[ticket.id,req.user.id,admin?1:0,body]);
        db.execute("UPDATE support_tickets SET status=CASE WHEN status='resolved' AND ?=0 THEN 'open' ELSE status END,updated_at=datetime('now','localtime') WHERE id=?",[admin?1:0,ticket.id]);
        if(admin&&ticket.user_id!==req.user.id)notify(ticket.user_id,`工单 #${ticket.id} 收到管理员回复。`,'tickets',ticket.id);
        audit(req,'ticket_reply',`回复工单 #${ticket.id}`);
    });res.status(201).json({message:'回复已发送'});
}));
router.put('/tickets/:id',wrap((req,res)=>{
    const ticket=own(req,row('SELECT * FROM support_tickets WHERE id=?',[idOf(req)])),admin=isAdmin(req);
    const status=pick(req.body.status,admin?['open','in_progress','resolved','closed']:['open','closed'],'工单状态');
    if(!admin&&status==='open'&&!['resolved','closed'].includes(ticket.status))throw fail(400,'该工单仍在处理中');
    db.atomic(()=>{
        db.execute("UPDATE support_tickets SET status=?,updated_at=datetime('now','localtime') WHERE id=?",[status,ticket.id]);
        if(admin&&ticket.user_id!==req.user.id)notify(ticket.user_id,`工单 #${ticket.id} 的处理状态已更新。`,'tickets',ticket.id);
        audit(req,'ticket_status',`工单 #${ticket.id} → ${status}`);
    });res.json({message:'工单状态已更新'});
}));
// Delete only records owned by the player, or records administered by staff.
router.delete('/requests/:id',wrap((req,res)=>{
    const request=own(req,row('SELECT * FROM resource_requests WHERE id=?',[idOf(req)]));
    db.atomic(()=>{
        db.execute("DELETE FROM player_notifications WHERE target='requests' AND target_id=?",[request.id]);
        db.execute('DELETE FROM resource_requests WHERE id=?',[request.id]);
        audit(req,'resource_delete',`删除添加申请 #${request.id}：${request.title}`);
    });
    res.json({message:'添加申请已删除'});
}));
router.delete('/tickets/:id',wrap((req,res)=>{
    const ticket=own(req,row('SELECT * FROM support_tickets WHERE id=?',[idOf(req)]));
    db.atomic(()=>{
        db.execute('DELETE FROM ticket_messages WHERE ticket_id=?',[ticket.id]);
        db.execute("DELETE FROM player_notifications WHERE target='tickets' AND target_id=?",[ticket.id]);
        db.execute('DELETE FROM support_tickets WHERE id=?',[ticket.id]);
        audit(req,'ticket_delete',`删除工单 #${ticket.id}：${ticket.subject}`);
    });
    res.json({message:'工单及相关回复已删除'});
}));
router.get('/notifications',wrap((req,res)=>{const data=listing(req,'player_notifications','t.user_id=?',[req.user.id]);data.unread=row('SELECT COUNT(*) AS count FROM player_notifications WHERE user_id=? AND is_read=0',[req.user.id]).count;res.json(data);}));
router.put('/notifications/read',wrap((req,res)=>{db.atomic(()=>db.execute('UPDATE player_notifications SET is_read=1 WHERE user_id=?',[req.user.id]));res.json({message:'全部消息已标记为已读'});}));
module.exports=router;
