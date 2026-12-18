const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const realFetch = global.fetch;
const source = fs.readFileSync(path.join(root,'public/js/auth.js'), 'utf8').replace("import { showToast } from './ui.js';", 'const showToast = () => {};');
let serial = 0;
async function authCase(responses) {
    const values = new Map([['ctmc_token','valid-session'],['ctmc_user','{"id":1}']]);
    global.localStorage = {getItem:key=>values.get(key), setItem:(key,value)=>values.set(key,value), removeItem:key=>values.delete(key)};
    global.window = {location:{pathname:'/login.html'}};
    const calls=[];
    global.fetch=async(url, options)=>{
        calls.push({url,options});
        if(url==='/api/csrf-token')return {ok:true,status:200,json:async()=>({csrfToken:'csrf-'+calls.length})};
        const reply=responses.shift();assert.ok(reply,'unexpected request');
        return {ok:reply.status<400,status:reply.status,json:async()=>reply.data};
    };
    const module=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')+'#'+serial++);
    return {module,values,calls};
}
async function main(){
    for(const page of ['profile','admin']){
        const html=fs.readFileSync(path.join(root,'public',page+'.html'),'utf8');
        const code=fs.readFileSync(path.join(root,'public/js/'+page+'.js'),'utf8');
        const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
        assert.equal(new Set(ids).size,ids.length,'duplicate IDs: '+page);
        const used=[...code.matchAll(/(?:getElementById|\$)\('([^']+)'\)/g)].map(match=>match[1]);
        const missing=[...new Set(used.filter(id=>!ids.includes(id)&&!code.includes('id="'+id+'"')))];
        assert.deepEqual(missing,[],page+' missing UI elements');
    }
    console.log('PASS workspace controls have matching elements and unique IDs');

    let context=await authCase([{status:403,data:{error:'权限不足'}}]);
    await assert.rejects(context.module.authFetch('/api/admin/users'),/权限不足/);
    assert.equal(context.values.get('ctmc_token'),'valid-session');
    context=await authCase([{status:401,data:{error:'会话过期'}}]);
    await assert.rejects(context.module.authFetch('/api/auth/me'),/会话过期/);
    assert.ok(!context.values.has('ctmc_token'));
    context=await authCase([{status:401,data:{error:'密码错误'}}]);
    await assert.rejects(context.module.authFetch('/api/auth/login'),/密码错误/);
    assert.equal(context.values.get('ctmc_token'),'valid-session');
    context=await authCase([{status:403,data:{error:'CSRF 令牌过期'}},{status:200,data:{message:'saved'}}]);
    assert.equal((await context.module.authFetch('/api/admin/settings',{method:'PUT',body:'{}'})).message,'saved');
    assert.equal(context.calls.filter(call=>call.url==='/api/csrf-token').length,2);
    assert.equal(context.values.get('ctmc_token'),'valid-session');
    console.log('PASS forbidden responses preserve login; expired sessions clear; CSRF retries once');

    const workspace=fs.readFileSync(path.join(root,'public/js/workspace.js'),'utf8').replace("import { initCopyButtons } from './copy.js';",'const initCopyButtons = () => {};');
    const {protectSubmit}=await import('data:text/javascript;base64,'+Buffer.from(workspace).toString('base64'));
    const button={disabled:false};const form={dataset:{},setAttribute(){},removeAttribute(){},querySelectorAll:()=>[button]};
    const event={preventDefault(){},currentTarget:form};let count=0,release;
    const handler=protectSubmit(async()=>{count++;await new Promise(resolve=>{release=resolve;});});
    const running=handler(event);await handler(event);assert.equal(count,1);assert.equal(button.disabled,true);release();await running;assert.equal(button.disabled,false);
    await assert.rejects(protectSubmit(async()=>{throw Error('network');})(event),/network/);
    assert.equal(button.disabled,false);assert.ok(!form.dataset.submitting);
    console.log('PASS forms reject duplicate submissions and recover after failures');

    // Compile the actual DB module with an isolated temporary data directory.
    const temp=fs.mkdtempSync(path.join(os.tmpdir(),'gcmc-regression-'));
    let db;
    try {
        fs.mkdirSync(path.join(temp,'src','models'),{recursive:true});
        const filename=path.join(temp,'src/models/db.js');
        const isolated=new Module(filename,module);isolated.filename=filename;isolated.paths=Module._nodeModulePaths(root);
        const normalRequire=isolated.require.bind(isolated);
        isolated.require=name=>name==='../middleware/security'?{sha256:value=>crypto.createHash('sha256').update(value).digest('hex')}:normalRequire(name);
        isolated._compile(fs.readFileSync(path.join(root,'src/models/db.js'),'utf8'),filename);
        process.env.ADMIN_PASSWORD=crypto.randomBytes(24).toString('hex');
        const originalLog=console.log;
        try {console.log=()=>{};db=await isolated.exports.getDb();}finally{console.log=originalLog;}
        const api=isolated.exports.sessionStmts;
        isolated.exports.stmts.insert('FixturePlayer','fixture@example.com','unused-hash','Fixture','user');
        const user=isolated.exports.stmts.findAll().find(user=>user.username==='FixturePlayer');
        api.createSession(user.id,'older-current',new Date(Date.now()+86400000).toISOString(),'Windows','127.0.0.1');
        api.createSession(user.id,'newer-other',new Date(Date.now()+86400000).toISOString(),'Mac','127.0.0.2');
        const sessions=api.getActiveSessions(user.id);
        assert.equal(sessions.length,2);
        const current=sessions.filter(s=>api.isCurrentSession(s.id,'older-current'));
        assert.equal(current.length,1);assert.equal(current[0].user_agent,'Windows');
        assert.equal(api.isCurrentSession(current[0].id,'newer-other'),false);
        api.revokeSession(current[0].id);
        assert.equal(api.isCurrentSession(current[0].id,'older-current'),false);
        console.log('PASS current-session detection uses the exact token, including revoked sessions');
        function compile(relative, overrides) {
            const filename=path.join(temp,'src',relative);fs.mkdirSync(path.dirname(filename),{recursive:true});
            const loaded=new Module(filename,module);loaded.filename=filename;loaded.paths=Module._nodeModulePaths(root);
            const fallback=loaded.require.bind(loaded);
            loaded.require=name=>Object.prototype.hasOwnProperty.call(overrides,name)?overrides[name]:fallback(name);
            loaded._compile(fs.readFileSync(path.join(root,'src',relative),'utf8'),filename);return loaded.exports;
        }
        const sha256=value=>crypto.createHash('sha256').update(value).digest('hex');
        const originalWarn=console.warn;let middleware;
        try {console.warn=()=>{};middleware=compile('middleware/auth.js',{'../models/db':isolated.exports,'./keys':{loadOrCreate:()=> 'isolated-fixture-signing-key'}});}finally{console.warn=originalWarn;}
        const overrides={'../models/tasks':require('../src/models/tasks'),'../models/db':isolated.exports,'../middleware/auth':middleware,'../models/mailer':{},'../middleware/security':{sha256},'../middleware/altcha':{altchaMiddleware:(req,res,next)=>next()}};
        const keys=compile('middleware/game-key.js',{'../models/db':isolated.exports,'./security':require('../src/middleware/security')});
        overrides['../middleware/game-key']=keys;
        delete process.env.GAME_API_KEY;
        const key=crypto.randomBytes(32).toString('hex');
        const check=value=>keys.verifyGameKey({headers:{'x-api-key':value},query:{apiKey:key}});
        assert.equal(check(''),false);
        isolated.exports.settingsStmts.set('game_api_key',key);
        assert.equal(check(undefined),false);
        assert.equal(check(key),true);
        process.env.GAME_API_KEY='short';
        assert.equal(check('short'),false);
        assert.equal(check(key),false);
        process.env.GAME_API_KEY=key+'2';
        assert.equal(check(key+'2'),true);
        delete process.env.GAME_API_KEY;
        isolated.exports.settingsStmts.set('game_api_key','');
        assert.equal(check(key),false);
        console.log('PASS game key validation, rotation and environment precedence');
        const website=compile('models/website.js',{'./db':isolated.exports});
        overrides['../models/website']=website;
        const catalogModel=require('../src/models/catalog');
        overrides['../models/catalog']={project:async(source,id)=>{catalogModel.projectId(source,id);return {source,id,title:'Canonical Create',url:'https://modrinth.com/mod/create',kind:source==='hangar'?'plugin':'mod',versions:['1.20.1'],loaders:source==='hangar'?['paper']:['forge']};},search:async()=>({items:[],total:0,page:1,pageSize:12})};
        const express=require('express');const app=express();app.use(express.json());
        app.use('/api/admin',compile('routes/admin.js',overrides));app.use('/api/auth',compile('routes/auth.js',overrides));app.use('/api/community',compile('routes/community.js',overrides));
        app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message}));
        isolated.exports.stmts.updateRole('admin',user.id);
        const admin=isolated.exports.stmts.findByIdFull(user.id);
        const adminToken=middleware.generateToken(admin);
        api.createSession(admin.id,middleware.hashToken(adminToken),new Date(Date.now()+86400000).toISOString(),'Fixture','127.0.0.1');
        const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
        global.fetch=realFetch;
        try {
            const base='http://127.0.0.1:'+server.address().port;
            const headers={'Content-Type':'application/json',Authorization:'Bearer '+adminToken};
            let configResponse=await realFetch(base+'/api/admin/website');assert.equal(configResponse.status,401);
            configResponse=await realFetch(base+'/api/admin/website',{headers});assert.equal(configResponse.status,200);
            const websiteConfig=await configResponse.json();assert.equal(websiteConfig.pingAddress,'mc.ctfun.top');
            websiteConfig.pingAddress='play.example.com:25566';websiteConfig.cards.push({title:'新的客户端',badge:'最新',description:'第一行\n第二行 <标签>',buttonText:'下载',url:'https://example.com/client.zip'});
            configResponse=await realFetch(base+'/api/admin/website',{headers,method:'PUT',body:JSON.stringify(websiteConfig)});assert.equal(configResponse.status,200);
            assert.equal(website.getWebsiteContent().pingAddress,'play.example.com:25566');assert.equal(website.getWebsiteContent().cards.length,2);
            for(const invalid of [{...websiteConfig,pingAddress:'https://example.com/path'},{...websiteConfig,pingAddress:'host:99999'},{...websiteConfig,cards:[{...websiteConfig.cards[0],url:'javascript:alert(1)'}]}]){
                configResponse=await realFetch(base+'/api/admin/website',{headers,method:'PUT',body:JSON.stringify(invalid)});assert.equal(configResponse.status,400);
            }
            assert.equal(website.getWebsiteContent().cards.length,2);
            configResponse=await realFetch(base+'/api/admin/settings',{headers});assert.ok(!(await configResponse.json()).settings.website_content);
            console.log('PASS website settings: admin authorization, persistence, multiline cards and invalid address/link rejection');
            let response=await realFetch(base+'/api/admin/users',{method:'POST',headers,body:JSON.stringify({username:'CreatedPlayer',email:'created@example.com',password:sha256('FixturePassword123')})});
            assert.equal(response.status,200);const created=await response.json();
            response=await realFetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'CreatedPlayer',password:sha256('FixturePassword123')})});
            assert.equal(response.status,200);const loggedIn=await response.json();assert.ok(loggedIn.token);
            response=await realFetch(base+'/api/auth/sessions',{headers:{Authorization:'Bearer '+loggedIn.token}});
            const sessionResult=await response.json();assert.equal(sessionResult.sessions.filter(s=>s.isCurrent).length,1);assert.ok(!JSON.stringify(sessionResult).includes('token_hash'));
            response=await realFetch(base+'/api/admin/users/'+created.userId+'/reset-password',{method:'POST',headers});
            assert.equal(response.status,200);const reset=await response.json();
            response=await realFetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'CreatedPlayer',password:sha256(reset.newPassword)})});
            assert.equal(response.status,200);await response.json();
            const request = async (route, token, body, method='POST') => {
                const r=await realFetch(base+route,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},...(body===undefined?{}:{body:JSON.stringify(body)})});
                return {status:r.status,data:await r.json()};
            };
            const playerToken=loggedIn.token;
            const secondId=isolated.exports.stmts.insert('SecondPlayer','second@example.com','unused','Other','user');
            const secondUser=isolated.exports.stmts.findByIdFull(secondId),secondToken=middleware.generateToken(secondUser);
            api.createSession(secondId,middleware.hashToken(secondToken),new Date(Date.now()+86400000).toISOString(),'Test','127.0.0.2');
            let result=await request('/api/community/requests',playerToken,{source:'modrinth',projectId:'create',title:'Untrusted title',reason:'希望添加自动化玩法，与朋友一起建造工厂。',gameVersion:'1.20.1',loader:'forge'});
            assert.equal(result.status,201,JSON.stringify(result.data));const resourceId=result.data.id;
            result=await request('/api/community/requests/'+resourceId,playerToken,undefined,'GET');assert.equal(result.status,200);assert.equal(result.data.request.title,'Canonical Create');
            result=await request('/api/community/requests/'+resourceId,secondToken,undefined,'GET');assert.equal(result.status,404);
            result=await request('/api/community/requests',playerToken,undefined,'GET');assert.equal(result.data.total,1);assert.equal(result.data.items[0].title,'Canonical Create');
            result=await request('/api/community/requests?scope=all',playerToken,undefined,'GET');assert.equal(result.status,403);
            result=await request('/api/community/requests',secondToken,undefined,'GET');assert.equal(result.data.total,0);
            result=await request('/api/community/requests',playerToken,{source:'modrinth',projectId:'create',reason:'再次申请自动化模组供大家一起游玩。'});assert.equal(result.status,409);
            result=await request('/api/community/requests',playerToken,{source:'modrinth',projectId:'another',reason:'申请另一个项目进行多人游玩。',gameVersion:'9.9'});assert.equal(result.status,400);
            result=await request('/api/community/requests/'+resourceId,playerToken,{status:'approved'},'PUT');assert.equal(result.status,400);
            result=await request('/api/community/requests/'+resourceId,secondToken,{status:'cancelled'},'PUT');assert.equal(result.status,404);
            result=await request('/api/community/requests/'+resourceId,adminToken,{status:'installed'},'PUT');assert.equal(result.status,400);
            result=await request('/api/community/requests/'+resourceId,adminToken,{status:'approved',note:'已通过，安排兼容性检查'},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/requests/'+resourceId,adminToken,{status:'installed',note:'已确认添加'},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/requests',playerToken,{source:'hangar',projectId:'EngineHub/WorldEdit',reason:'希望使用插件改善建造操作，方便玩家建设公共区域。',gameVersion:'unsupported-old-client-value',loader:'forge'});assert.equal(result.status,201);const pluginRequestId=result.data.id;
            result=await request('/api/community/requests/'+pluginRequestId,playerToken,undefined,'GET');assert.equal(result.data.request.game_version,'');assert.equal(result.data.request.loader,'paper');
            result=await request('/api/community/favorites',playerToken,{source:'modrinth',projectId:'create'});assert.equal(result.status,201);
            result=await request('/api/community/favorites',playerToken,{source:'modrinth',projectId:'create'});assert.equal(result.status,201);
            result=await request('/api/community/favorites',playerToken,undefined,'GET');assert.equal(result.data.total,1);
            const favoriteId=result.data.items[0].id;
            result=await request('/api/community/favorites/'+favoriteId,secondToken,undefined,'DELETE');assert.equal(result.status,200);
            result=await request('/api/community/favorites',playerToken,undefined,'GET');assert.equal(result.data.total,1);
            result=await request('/api/community/tickets',playerToken,{subject:'游戏账号无法绑定',category:'account',body:'在游戏中输入绑定命令后页面没有更新，请帮忙查看。'});assert.equal(result.status,201);const ticketId=result.data.id;
            for(const method of ['GET','PUT','POST']){
                const suffix=method==='POST'?'/messages':'';
                result=await request('/api/community/tickets/'+ticketId+suffix,secondToken,method==='GET'?undefined:{body:'不属于我的工单',status:'closed'},method);assert.equal(result.status,404);
            }
            result=await request('/api/community/tickets?scope=all',playerToken,undefined,'GET');assert.equal(result.status,403);
            result=await request('/api/community/tickets/'+ticketId+'/messages',adminToken,{body:'请确认游戏名是否与绑定账号一致。'});assert.equal(result.status,201);
            result=await request('/api/community/tickets/'+ticketId,adminToken,{status:'closed'},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/tickets/'+ticketId+'/messages',playerToken,{body:'继续回复'});assert.equal(result.status,400);
            result=await request('/api/community/tickets/'+ticketId,playerToken,{status:'open'},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/tickets/'+ticketId+'/messages',playerToken,{body:'已确认游戏账号，感谢帮助。'});assert.equal(result.status,201);
            isolated.exports.communityStmts.atomic(()=>{for(let i=0;i<23;i++)isolated.exports.communityStmts.insert('INSERT INTO ticket_messages (ticket_id,user_id,body) VALUES (?,?,?)',[ticketId,created.userId,'extra reply '+i]);});
            result=await request('/api/community/tickets/'+ticketId+'?page=1',playerToken,undefined,'GET');assert.equal(result.data.messages.length,20);
            result=await request('/api/community/tickets/'+ticketId,playerToken,undefined,'GET');assert.equal(result.data.page,2);assert.equal(result.data.messages.length,6);
            result=await request('/api/community/notifications',playerToken,undefined,'GET');assert.ok(result.data.unread>=3);
            result=await request('/api/community/notifications/read',secondToken,{},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/notifications',playerToken,undefined,'GET');assert.ok(result.data.unread>=3);
            result=await request('/api/community/notifications/read',playerToken,{},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/notifications',playerToken,undefined,'GET');assert.equal(result.data.unread,0);
            isolated.exports.communityStmts.atomic(()=>{for(let i=0;i<45;i++)isolated.exports.communityStmts.execute('INSERT INTO activity_logs (user_id,action,detail,ip_address) VALUES (?,?,?,?)',[created.userId,'fixture','entry '+i,'127.0.0.1']);});
            result=await request('/api/auth/activity-log?page=1',playerToken,undefined,'GET');assert.equal(result.data.pageSize,20);assert.equal(result.data.logs.length,20);const firstPageIds=result.data.logs.map(x=>x.id);
            result=await request('/api/auth/activity-log?page=2',playerToken,undefined,'GET');assert.equal(result.data.logs.length,20);assert.ok(result.data.logs.every(x=>!firstPageIds.includes(x.id)&&x.user_id===created.userId));
            result=await request('/api/auth/activity-log?page=-1',playerToken,undefined,'GET');assert.equal(result.status,400);
            result=await request('/api/community/summary',playerToken,undefined,'GET');assert.equal(result.data.favorites,1);assert.equal(result.data.tickets,1);
            result=await request('/api/community/tickets/'+ticketId,adminToken,{status:'resolved'},'PUT');assert.equal(result.status,200);
            result=await request('/api/community/tickets/'+ticketId+'/messages',playerToken,{body:'还有一点需要补充，麻烦继续查看。'});assert.equal(result.status,201);
            result=await request('/api/community/tickets/'+ticketId,playerToken,undefined,'GET');assert.equal(result.data.ticket.status,'open');
            result=await request('/api/community/tickets/'+ticketId,secondToken,undefined,'DELETE');assert.equal(result.status,404);
            result=await request('/api/community/tickets/'+ticketId,playerToken,undefined,'GET');assert.equal(result.status,200);
            result=await request('/api/community/requests/'+resourceId,secondToken,undefined,'DELETE');assert.equal(result.status,404);
            result=await request('/api/community/requests/'+resourceId,playerToken,undefined,'GET');assert.equal(result.status,200);
            result=await request('/api/community/tickets/'+ticketId,playerToken,undefined,'DELETE');assert.equal(result.status,200);
            result=await request('/api/community/tickets/'+ticketId,playerToken,undefined,'GET');assert.equal(result.status,404);
            assert.equal(isolated.exports.communityStmts.query('SELECT COUNT(*) AS count FROM ticket_messages WHERE ticket_id=?',[ticketId])[0].count,0);
            assert.equal(isolated.exports.communityStmts.query("SELECT COUNT(*) AS count FROM player_notifications WHERE target='tickets' AND target_id=?",[ticketId])[0].count,0);
            result=await request('/api/community/requests/'+resourceId,playerToken,undefined,'DELETE');assert.equal(result.status,200);
            result=await request('/api/community/requests/'+resourceId,playerToken,undefined,'GET');assert.equal(result.status,404);
            assert.equal(isolated.exports.communityStmts.query("SELECT COUNT(*) AS count FROM player_notifications WHERE target='requests' AND target_id=?",[resourceId])[0].count,0);
            result=await request('/api/community/requests/'+pluginRequestId,adminToken,undefined,'DELETE');assert.equal(result.status,200);
            result=await request('/api/community/summary',playerToken,undefined,'GET');assert.equal(result.data.tickets,0);assert.equal(result.data.pending,0);
            console.log('PASS deletion ownership, staff access, cascading replies/notifications and updated counters');
            console.log('PASS community: canonical resources, duplicates, compatibility, approvals, private tickets/replies, favorites, notifications and 20-row logs');
            isolated.exports.stmts.banUser(admin.id,'fixture');
            response=await realFetch(base+'/api/admin/users',{headers});assert.equal(response.status,403);await response.json();
            console.log('PASS isolated API: account creation and password reset can log in; sessions identify current token; banned admins rejected');
        } finally {server.close();server.closeAllConnections?.();}

        const backup=isolated.exports.exportBuffer();
        isolated.exports.settingsStmts.set('fixture','changed');
        assert.throws(()=>isolated.exports.restoreFromBuffer(backup.subarray(0,100)));
        const incomplete=new (require('node:sqlite').DatabaseSync)(':memory:');
        incomplete.exec('CREATE TABLE users(id,username,password_hash,role,email)');
        assert.throws(()=>isolated.exports.restoreFromBuffer(Buffer.from(incomplete.serialize())),/Invalid user schema/);
        incomplete.close();
        assert.equal(isolated.exports.settingsStmts.get('fixture'),'changed');
        isolated.exports.restoreFromBuffer(backup);
        db=await isolated.exports.getDb();
        assert.equal(isolated.exports.settingsStmts.get('fixture'),null);
        assert.equal(isolated.exports.stmts.findByIdFull(user.id).username,'FixturePlayer');
        console.log('PASS database snapshot, invalid restore isolation and valid restore');
    } finally {
        db?.close();
        const resolved=path.resolve(temp);
        assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(resolved).startsWith('gcmc-regression-'));
        fs.rmSync(resolved,{recursive:true,force:true});
    }
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
