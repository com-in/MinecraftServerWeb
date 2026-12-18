// Read-only UI fixture. Does not read or change production account data.
const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();
const root = path.resolve(__dirname, '..', 'public');
const user = {id:1,username:'PreviewPlayer',nickname:'示例玩家',email:'player@example.com',role:'admin',status:'active',email_verified:1,totp_enabled:0,created_at:'2026-10-01 12:00:00',avatar_url:null};
const users = Array.from({length:29},(_,i)=>({...user,id:i+1,username:'Player'+String(i+1).padStart(2,'0'),nickname:i?'社群玩家':'示例管理员',email:`player${i+1}@example.com`,role:i?'user':'admin',status:i===4?'banned':'active',totp_enabled:i%3===0?1:0,mc_bound_count:i%2}));
app.use('/api', (req,res)=>{
    if(req.method!=='GET')return res.status(405).json({error:'界面预览为只读，操作未提交'});
    const p=req.path;
    if(p==='/csrf-token')return res.json({csrfToken:'fixture-csrf'});
    const summary={pending:1,tickets:1,unread:1,favorites:0,queue:{requests:1,tickets:1}};
    const overview={sessions:2,logins:1,bindings:[],summary};
    if(p==='/auth/me')return res.json({user,overview});
    if(p==='/auth/overview')return res.json(overview);
    if(p==='/admin/overview')return res.json({user,stats:{total:users.length,admins:1,banned:1,twoFa:10},summary,backups:[]});
    if(p==='/auth/sessions')return res.json({sessions:[{id:2,userAgent:'Mozilla/5.0 (Macintosh)',ipAddress:'127.0.0.2',createdAt:'2026-10-27 11:00:00',isCurrent:false},{id:1,userAgent:'Mozilla/5.0 (Windows)',ipAddress:'127.0.0.1',createdAt:'2026-10-27 10:00:00',isCurrent:true}]});
    if(p==='/auth/login-history'){const page=Math.min(3,Math.max(1,Number(req.query.page)||1));const logs=Array.from({length:45},(_,i)=>({id:45-i,created_at:'2026-10-27 12:00:00',ip_address:'127.0.0.1',success:1,action:'login',detail:'示例记录 '+(45-i)}));return res.json({logs:logs.slice((page-1)*20,page*20),page,pages:3,total:45,pageSize:20});}
    if(p==='/auth/activity-log'){const page=Math.min(3,Math.max(1,Number(req.query.page)||1));const logs=Array.from({length:45},(_,i)=>({id:45-i,created_at:'2026-10-27 12:00:00',ip_address:'127.0.0.1',success:1,action:'login',detail:'示例记录 '+(45-i)}));return res.json({logs:logs.slice((page-1)*20,page*20),page,pages:3,total:45,pageSize:20});}
    if(p==='/game/bindings')return res.json({bindings:[]});
    if(p==='/community/summary')return res.json({pending:1,tickets:1,unread:1,favorites:0,queue:{requests:1,tickets:1}});
    if(p==='/community/catalog/project')return res.json({project:{source:req.query.source,id:req.query.id,title:req.query.source==='hangar'?'WorldEdit':'Create',kind:req.query.source==='hangar'?'plugin':'mod',versions:['1.20.1'],loaders:req.query.source==='hangar'?['paper']:['forge']}});
    if(p==='/community/catalog')return res.json({items:req.query.source==='hangar'?[{source:'hangar',id:'EngineHub/WorldEdit',title:'WorldEdit',kind:'plugin',description:'建造工具插件',url:'https://hangar.papermc.io/EngineHub/WorldEdit',loaders:['paper'],versions:['1.20.1']}]:[{source:'modrinth',id:'LNytGWDc',title:'Create',description:'机械动力 · 自动化与创造',url:'https://modrinth.com/mod/create',author:'simibubi',versions:['1.20.1','1.21.1'],loaders:['forge','neoforge'],downloads:28000000}],total:1,page:1,pageSize:12});
    if(p==='/community/requests')return res.json({items:[{id:1,user_id:1,source:'modrinth',project_id:'LNytGWDc',title:'Create',project_url:'https://modrinth.com/mod/create',reason:'希望添加更多自动化与建筑玩法，和朋友一起建造工厂。',game_version:'1.20.1',loader:'forge',status:'pending',admin_note:'',created_at:'2026-10-27 12:00:00',username:'PreviewPlayer',nickname:'示例玩家'}],total:1,page:1,pages:1,pageSize:20});
    if(p==='/community/tickets')return res.json({items:[{id:1,subject:'游戏账号绑定问题',category:'account',status:'open',updated_at:'2026-10-27 12:00:00',username:'PreviewPlayer',nickname:'示例玩家'}],total:1,page:1,pages:1,pageSize:20});
    if(p==='/community/tickets/1')return res.json({ticket:{id:1,subject:'游戏账号绑定问题',category:'account',status:'open'},messages:[{id:1,body:'输入绑定命令后尚未看到绑定状态，想请管理帮忙查看。',nickname:'示例玩家',is_staff:0,created_at:'2026-10-27 12:00:00'}],total:1,page:1,pages:1});
    if(p==='/community/notifications'||p==='/community/favorites')return res.json({items:[],total:0,page:1,pages:1,pageSize:20,unread:0});
    if(p==='/admin/users'){
        const filtered=users.filter(u=>(!req.query.role||u.role===req.query.role)&&(!req.query.status||u.status===req.query.status)&&
            [u.username,u.email,u.nickname].some(v=>v.toLowerCase().includes((req.query.q||'').toLowerCase())));
        const pages=Math.max(1,Math.ceil(filtered.length/20)),page=Math.min(pages,Math.max(1,Number(req.query.page)||1));
        return res.json({users:filtered.slice((page-1)*20,page*20),total:filtered.length,pages,page});
    }
    if(p==='/admin/backups')return res.json({backups:[]});
    if(p==='/admin/settings')return res.json({settings:{game_api_key:{key:'game_api_key',description:'游戏插件接口密钥',isSecret:true,hasValue:true},server_address:{key:'server_address',value:'mc.ctfun.top',description:'服务器连接地址'}}});
    if(p==='/admin/smtp-config')return res.json({smtp:{host:'',port:587,secure:false,hasPass:false}});
    return res.json({});
});
for(const page of ['profile','admin'])app.get('/'+page+'.html',(req,res)=>{
    const bootstrap='<script>localStorage.setItem("ctmc_token","ui-preview");localStorage.setItem("ctmc_user",'+JSON.stringify(JSON.stringify(user))+');</script>';
    res.type('html').send(fs.readFileSync(path.join(root,page+'.html'),'utf8').replace('<head>','<head>'+bootstrap+'<style>body[data-preview]::after{content:attr(data-preview);position:fixed;bottom:10px;right:10px;z-index:2000;background:#233b30;color:#fff;border-radius:99px;padding:6px 12px;font-size:12px;pointer-events:none}</style>').replace('<body class=', '<body data-preview="示例数据 · 只读预览" class='));
});
for(const folder of ['css','js','images','vendor'])app.use('/'+folder,express.static(path.join(root,folder)));
app.listen(3001,'127.0.0.1',()=>console.log('Read-only fixture http://localhost:3001/profile.html'));
