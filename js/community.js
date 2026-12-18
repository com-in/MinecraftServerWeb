import { authFetch } from './auth.js';
import { showToast, confirmAction, popconfirm } from './feedback.js';
import { protectSubmit } from './workspace.js';

const labels={pending:'待审核',approved:'已通过',rejected:'未通过',installed:'已添加',cancelled:'已撤回',open:'待处理',in_progress:'处理中',resolved:'已解决',closed:'已关闭'};
const categories={game:'游戏求助',account:'账号问题',bug:'问题反馈',suggestion:'玩法建议',other:'其他'};
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const $=id=>document.getElementById(id);
const api=(path,options={})=>authFetch('/api/community'+path,options);
const send=(path,body,method='POST')=>api(path,{method,body:JSON.stringify(body)});
const statusTag=status=>`<span class="community-status status-${escape(status)}">${escape(labels[status]||status)}</span>`;
const projectLink=url=>{try{const u=new URL(url);return u.protocol==='https:'&&['modrinth.com','hangar.papermc.io'].includes(u.hostname)?escape(u.href):'#';}catch{return '#';}};
const loading=el=>{el.innerHTML='<div class="community-empty" role="status">正在加载…</div>';el.setAttribute('aria-busy','true');};
const empty=(el,message)=>{el.innerHTML=`<div class="community-empty">${escape(message)}</div>`;};

export function initCommunity({staff=false,navigate}){
    const prefix=staff?'staff':'player', pages=new Map(), loaders=new Map();
    let catalogMode='browse', catalogItems=new Map(), searchPage=1, selectedProject=null, requestRecords=new Map(), reviewId=null, activeTicket=null;
    const generations=new Map();
    async function loadSafely(key,el,work){
        const token=(generations.get(key)||0)+1;generations.set(key,token);loading(el);
        try{const data=await work();if(generations.get(key)!==token)return null;return data;}
        catch(error){if(generations.get(key)===token){empty(el,error.message);showToast(error.message,{type:'error'});}return null;}
        finally{if(generations.get(key)===token)el.removeAttribute('aria-busy');}
    }
    function pager(name,data){
        const node=document.querySelector(`[data-pager="${name}"]`);if(!node)return;
        const page=data.page||1,total=data.total||0,count=data.pages||Math.max(1,Math.ceil(total/(data.pageSize||20)));
        pages.set(name,page);node.querySelector('span').textContent=`${page} / ${count} · 共 ${total} 条`;
        node.querySelector('[data-direction="prev"]').disabled=page<=1;
        node.querySelector('[data-direction="next"]').disabled=page>=count;
    }
    document.querySelectorAll('[data-pager]').forEach(node=>{
        const name=node.dataset.pager;
        if(name.endsWith('-logs'))return;
        node.addEventListener('click',event=>{
            const button=event.target.closest('button[data-direction]');if(!button||button.disabled)return;
            loaders.get(name)?.((pages.get(name)||1)+(button.dataset.direction==='next'?1:-1));
        });
    });
    function badge(id,count){const el=$(id);if(el){el.hidden=!count;el.textContent=String(count);}}
    async function summary(){
        try{
            const data=await api('/summary');
            if(staff){badge('staff-request-badge',data.queue?.requests||0);badge('staff-ticket-badge',data.queue?.tickets||0);$('staff-community-summary').innerHTML=`<button type="button" data-go-community="requests"><span>待审核申请</span><strong>${data.queue?.requests||0}</strong></button><button type="button" data-go-community="tickets"><span>待处理工单</span><strong>${data.queue?.tickets||0}</strong></button>`;}
            else {badge('player-unread-badge',data.unread);$('player-community-summary').innerHTML=`<button type="button" data-go-community="requests"><span>处理中申请</span><strong>${data.pending}</strong></button><button type="button" data-go-community="tickets"><span>未结束工单</span><strong>${data.tickets}</strong></button><button type="button" data-go-community="notifications"><span>未读消息</span><strong>${data.unread}</strong></button><button type="button" data-go-community="catalog"><span>收藏的项目</span><strong>${data.favorites}</strong></button>`;}
        }catch{/* Page-level requests show detailed errors; counters must not interrupt navigation. */}
    }
    document.addEventListener('click',event=>{const link=event.target.closest('[data-go-community]');if(link)navigate(link.dataset.goCommunity);});
    document.querySelectorAll('[data-hide-form]').forEach(button=>button.addEventListener('click',()=>{button.closest('form').hidden=true;}));
    let lastSummary=0;
    window.addEventListener('focus',()=>{if(Date.now()-lastSummary>60000){lastSummary=Date.now();summary();}});

    async function loadCatalog(page=1){
        const el=$('catalog-results');
        const form=$('catalog-search');
        const params=new URLSearchParams(new FormData(form));params.set('page',String(page));
        const mode=catalogMode;
        const data=await loadSafely('catalog',el,()=>api(mode==='favorites'?'/favorites?page='+page:'/catalog?'+params));
        if(!data)return;
        searchPage=page;catalogItems=new Map();
        const items=data.items||[];
        el.classList.toggle('showing-favorites',mode==='favorites');
        if(!items.length)empty(el,mode==='favorites'?'还没有收藏的项目，先去资源库看看吧。':'没有找到匹配项目，试试英文关键词，或放宽游戏版本与加载器条件。');
        else el.innerHTML=items.map((raw,index)=>{
            const p=mode==='favorites'?{source:raw.source,id:raw.project_id,title:raw.title,url:raw.project_url,description:'已收藏的项目',favoriteId:raw.id,versions:[],loaders:[]}:raw;
            const key=String(index);catalogItems.set(key,p);
            return `<article class="community-resource"><div class="community-resource-title">${p.icon?`<img src="${escape(p.icon)}" alt="" width="44" height="44" loading="lazy">`:'<span class="community-resource-icon" aria-hidden="true">▦</span>'}<div><span class="community-source">${p.source==='hangar'?'PAPER HANGAR':'MODRINTH'}</span><h3>${escape(p.title)}</h3></div></div><p>${escape(p.description)}</p><div class="community-meta">${p.author?`<span>${escape(p.author)}</span>`:''}${p.downloads?`<span>${new Intl.NumberFormat('zh-CN',{notation:'compact'}).format(p.downloads)} 次下载</span>`:''}<span>${escape((p.loaders||[]).join(' / '))}</span></div>${p.versions?.length?`<p class="community-version">支持版本：${escape(p.versions.slice(-5).join('、'))}${p.versions.length>5?' 等':''}</p>`:''}<div class="community-actions"><a href="${projectLink(p.url)}" target="_blank" rel="noopener noreferrer">项目页 ↗</a><button type="button" class="auth-btn secondary" data-resource="favorite" data-key="${key}">${mode==='favorites'?'取消收藏':'收藏'}</button><button type="button" class="auth-btn" data-resource="apply" data-key="${key}">申请添加</button></div></article>`;
        }).join('');
        $('catalog-count').textContent=`${mode==='favorites'?'我的收藏':'搜索结果'} · ${data.total} 个项目`;
        $('catalog-browse').setAttribute('aria-pressed',String(mode==='browse'));$('catalog-favorites').setAttribute('aria-pressed',String(mode==='favorites'));
        pager('catalog',data);
    }
    async function openApplication(project){
        // Favorites also resolve fresh metadata so the form always knows the project type.
        const detail=await api('/catalog/project?'+new URLSearchParams({source:project.source,id:project.id}));
        project=detail.project;
        const dialog=$('resource-apply-dialog'),form=$('resource-apply-form');selectedProject=project;
        const plugin=project.source==='hangar'||project.kind==='plugin'||(project.loaders||[]).some(loader=>['paper','purpur','spigot','bukkit','folia','velocity','waterfall'].includes(loader));
        form.reset();form.querySelector('.community-form-error').textContent='';$('resource-apply-name').textContent=project.title;
        $('resource-apply-title').textContent=plugin?'申请添加插件':'申请添加 Mod';
        const version=form.elements.gameVersion;
        version.disabled=plugin;version.required=false;version.closest('label').hidden=plugin;
        version.value=plugin?'':$('catalog-search').elements.version.value;
        const loader=form.elements.loader,available=project.loaders||[];
        const preferred=plugin?(available.includes('paper')?'paper':available[0]||''):$('catalog-search').elements.loader.value;
        loader.value=available.includes(preferred)?preferred:available.length===1?available[0]:'';
        loader.closest('label').hidden=plugin;loader.disabled=plugin;
        $('resource-apply-help').textContent=plugin?'只需填写申请理由，插件平台会自动识别，版本兼容性由腐竹确认。':'已自动带入搜索条件；请按服务器环境选择版本和加载器。';
        if(!dialog.open)dialog.showModal();
        form.elements.reason.focus();
    }
    if(!staff){
        $('catalog-search').addEventListener('submit',protectSubmit(async()=>{catalogMode='browse';await loadCatalog(1);}));
        $('catalog-source').addEventListener('change',()=>{const hangar=$('catalog-source').value==='hangar';const form=$('catalog-search');form.elements.loader.disabled=hangar;form.elements.version.disabled=hangar;if(hangar){form.elements.loader.value='';form.elements.version.value='';}form.elements.version.placeholder=hangar?'以项目页为准':'例如 1.20.1';});
        $('catalog-browse').onclick=()=>{catalogMode='browse';loadCatalog(1);};$('catalog-favorites').onclick=()=>{catalogMode='favorites';loadCatalog(1);};
        loaders.set('catalog',loadCatalog);
        $('catalog-results').addEventListener('click',async event=>{
            const button=event.target.closest('[data-resource]');if(!button||button.disabled)return;const p=catalogItems.get(button.dataset.key);if(!p)return;
            button.disabled=true;
            try{
                if(button.dataset.resource==='apply'){await openApplication(p);return;}
                if(p.favoriteId){await api('/favorites/'+p.favoriteId,{method:'DELETE'});await loadCatalog(searchPage);showToast('已取消收藏');}
                else{await send('/favorites',{source:p.source,projectId:p.id});showToast('已收藏项目');button.textContent='已收藏';}
                summary();
            }catch(error){showToast(error.message,{type:'error'});}finally{button.disabled=false;}
        });
        $('resource-apply-cancel').onclick=()=>$('resource-apply-dialog').close();
        $('resource-apply-form').addEventListener('submit',protectSubmit(async event=>{
            const form=event.currentTarget, errorEl=form.querySelector('.community-form-error');errorEl.textContent='';
            try{const data=await send('/requests',{...Object.fromEntries(new FormData(form)),source:selectedProject.source,projectId:selectedProject.id});$('resource-apply-dialog').close();showToast(data.message);navigate('requests');summary();}
            catch(error){errorEl.textContent=error.message;}
        }));
    }
    async function deleteRecord(kind,id,button){
        const ticket=kind==='tickets';
        const label=ticket?'工单':'添加申请';
        if(!await popconfirm(button,'删除'+label,ticket?'确定永久删除这条工单及所有回复吗？相关通知也会清理，删除后无法恢复。':'确定永久删除这条添加申请吗？相关通知也会清理，删除后无法恢复。',true))return;
        button.disabled=true;
        try{
            const result=await api('/'+kind+'/'+id,{method:'DELETE'});
            if(ticket&&activeTicket===id){generations.set('thread',(generations.get('thread')||0)+1);const thread=$(prefix+'-thread');thread.hidden=true;thread.innerHTML='';activeTicket=null;}
            if(!ticket&&staff&&reviewId===id){$('staff-review-form').hidden=true;reviewId=null;}
            showToast(result.message);
            await (ticket?loadTickets:loadRequests)(pages.get(prefix+'-'+kind)||1);
        }catch(error){showToast(error.message,{type:'error'});}
        finally{button.disabled=false;}
    }
    async function loadRequests(page=1){
        const el=$(prefix+'-requests-list'),params=new URLSearchParams({page:String(page),status:$(prefix+'-request-filter').value});if(staff)params.set('scope','all');
        const data=await loadSafely('requests',el,()=>api('/requests?'+params));if(!data)return;requestRecords=new Map(data.items.map(item=>[String(item.id),item]));
        if(!data.items.length)empty(el,staff?'没有符合条件的申请。':'还没有符合条件的添加申请。到资源探索中选择一个项目吧。');
        else el.innerHTML=data.items.map(item=>`<article class="community-card" id="request-${item.id}"><div class="community-row-head"><div><span class="community-source">#${item.id} · ${item.source==='hangar'?'PAPER HANGAR':'MODRINTH'}</span><h3>${escape(item.title)}</h3></div>${statusTag(item.status)}</div><div class="community-meta">${staff?`<span>申请人：${escape(item.nickname||item.username)}</span>`:''}<span>${item.source==='hangar'||['paper','purpur','spigot','bukkit','folia','velocity','waterfall'].includes(item.loader)?escape((item.loader||'Paper').toUpperCase())+' 插件':escape(item.game_version||'未指定版本')+' / '+escape(item.loader||'未指定加载器')}</span><time>${escape(item.created_at)}</time></div><p class="community-body">${escape(item.reason)}</p>${item.admin_note?`<div class="community-note"><strong>处理说明</strong><p>${escape(item.admin_note)}</p></div>`:''}<div class="community-actions"><a href="${projectLink(item.project_url)}" target="_blank" rel="noopener noreferrer">项目页 ↗</a>${staff&&item.status!=='cancelled'?`<button type="button" class="auth-btn secondary" data-review="${item.id}">处理申请</button>`:item.status==='pending'?`<button type="button" class="auth-btn secondary" data-cancel-request="${item.id}">撤回</button>`:''}<button type="button" class="auth-btn danger-outline" data-delete-request="${item.id}">删除</button></div></article>`).join('');
        pager(prefix+'-requests',data);summary();
    }
    $(prefix+'-request-filter').onchange=()=>loadRequests(1);$(prefix+'-requests-refresh').onclick=()=>loadRequests(pages.get(prefix+'-requests')||1);loaders.set(prefix+'-requests',loadRequests);
    $(prefix+'-requests-list').addEventListener('click',async event=>{
        const button=event.target.closest('[data-review],[data-cancel-request],[data-delete-request]');if(!button||button.disabled)return;
        if(button.dataset.deleteRequest){await deleteRecord('requests',Number(button.dataset.deleteRequest),button);return;}
        if(button.dataset.review){const item=requestRecords.get(button.dataset.review);reviewId=item.id;const form=$('staff-review-form');form.hidden=false;form.reset();$('staff-review-title').textContent='处理申请 #'+item.id+' · '+item.title;const allowed={pending:['approved','rejected','pending'],approved:['installed','rejected','pending','approved'],rejected:['pending','rejected'],installed:['installed']}[item.status]||[];form.elements.status.innerHTML=allowed.map(status=>'<option value="'+status+'">'+labels[status]+'</option>').join('');form.elements.note.value=item.admin_note||'';form.querySelector('.community-form-error').textContent='';form.scrollIntoView({behavior:'smooth',block:'center'});form.elements.status.focus();return;}
        if(!await popconfirm(button,'撤回申请','确定撤回这条待审核申请吗？'))return;
        button.disabled=true;try{const data=await send('/requests/'+button.dataset.cancelRequest,{status:'cancelled'},'PUT');showToast(data.message);await loadRequests(pages.get(prefix+'-requests')||1);}catch(error){showToast(error.message,{type:'error'});}finally{button.disabled=false;}
    });
    if(staff)$('staff-review-form').addEventListener('submit',protectSubmit(async event=>{
        const form=event.currentTarget,errorEl=form.querySelector('.community-form-error'),data=Object.fromEntries(new FormData(form));errorEl.textContent='';
        if(data.status==='rejected'&&data.note.trim().length<2){errorEl.textContent='请填写不通过的原因。';return;}
        if(!await confirmAction('确认处理申请','处理结果会通知申请人，确定保存吗？',data.status==='rejected'))return;
        try{const result=await send('/requests/'+reviewId,data,'PUT');form.hidden=true;showToast(result.message);await loadRequests(pages.get(prefix+'-requests')||1);}catch(error){errorEl.textContent=error.message;}
    }));

    async function loadTickets(page=1){
        const el=$(prefix+'-tickets-list'),params=new URLSearchParams({page:String(page),status:$(prefix+'-ticket-filter').value});if(staff)params.set('scope','all');
        const data=await loadSafely('tickets',el,()=>api('/tickets?'+params));if(!data)return;
        if(!data.items.length)empty(el,staff?'没有符合条件的工单。':'暂无工单，需要帮助时可以创建一条。');
        else el.innerHTML=data.items.map(item=>`<article class="community-card community-ticket-row"><div><span class="community-source">#${item.id} · ${escape(categories[item.category])}</span><h3><button type="button" class="community-text-button" data-ticket="${item.id}">${escape(item.subject)}</button></h3><div class="community-meta">${staff?`<span>${escape(item.nickname||item.username)}</span>`:''}<time>更新于 ${escape(item.updated_at)}</time></div></div><div class="community-actions">${statusTag(item.status)}<button type="button" class="auth-btn secondary" data-ticket="${item.id}">查看</button><button type="button" class="auth-btn danger-outline" data-delete-ticket="${item.id}">删除</button></div></article>`).join('');
        pager(prefix+'-tickets',data);summary();
    }
    $(prefix+'-ticket-filter').onchange=()=>loadTickets(1);$(prefix+'-tickets-refresh').onclick=()=>loadTickets(pages.get(prefix+'-tickets')||1);loaders.set(prefix+'-tickets',loadTickets);
    $(prefix+'-tickets-list').addEventListener('click',event=>{const button=event.target.closest('[data-ticket],[data-delete-ticket]');if(!button||button.disabled)return;if(button.dataset.deleteTicket)deleteRecord('tickets',Number(button.dataset.deleteTicket),button);else openTicket(Number(button.dataset.ticket));});
    if(!staff){
        $('player-ticket-new').onclick=()=>{const form=$('player-ticket-form');form.hidden=false;form.elements.subject.focus();};
        $('player-ticket-form').addEventListener('submit',protectSubmit(async event=>{
            const form=event.currentTarget,errorEl=form.querySelector('.community-form-error');errorEl.textContent='';
            try{const result=await send('/tickets',Object.fromEntries(new FormData(form)));form.reset();form.hidden=true;showToast(result.message);await loadTickets(1);await openTicket(result.id);}
            catch(error){errorEl.textContent=error.message;}
        }));
    }
    async function openTicket(id,page){
        const el=$(prefix+'-thread');el.hidden=false;activeTicket=id;
        const data=await loadSafely('thread',el,()=>api('/tickets/'+id+(page?'?page='+page:'')));if(!data)return;
        const t=data.ticket;
        el.innerHTML=`<div class="community-row-head"><div><span class="community-source">工单 #${t.id} · ${escape(categories[t.category])}</span><h3>${escape(t.subject)}</h3></div><div class="community-actions"><button type="button" class="auth-btn danger-outline" data-delete-ticket="${t.id}">删除</button><button type="button" class="auth-btn secondary" data-thread-close>收起</button></div></div><div class="community-toolbar">${statusTag(t.status)}${staff?`<label>处理状态 <select id="${prefix}-thread-status">${Object.entries(labels).filter(([key])=>['open','in_progress','resolved','closed'].includes(key)).map(([key,label])=>`<option value="${key}" ${key===t.status?'selected':''}>${label}</option>`).join('')}</select></label><button type="button" class="auth-btn secondary" data-ticket-status>更新状态</button>`:`<button type="button" class="auth-btn secondary" data-ticket-status="${['closed','resolved'].includes(t.status)?'open':'closed'}">${['closed','resolved'].includes(t.status)?'重新打开':'关闭工单'}</button>`}</div><div class="community-messages">${data.messages.map(message=>`<article class="community-message ${message.is_staff?'staff-message':''}"><div class="community-meta"><strong>${escape(message.nickname||message.username)}</strong>${message.is_staff?'<span>管理回复</span>':''}<time>${escape(message.created_at)}</time></div><p>${escape(message.body)}</p></article>`).join('')}</div><div class="community-pagination"><button type="button" class="auth-btn secondary" data-thread-page="${data.page-1}" ${data.page<=1?'disabled':''}>较早回复</button><span>${data.page} / ${data.pages} · 共 ${data.total} 条</span><button type="button" class="auth-btn secondary" data-thread-page="${data.page+1}" ${data.page>=data.pages?'disabled':''}>较新回复</button></div>${t.status==='closed'?'<p class="community-description">工单已关闭，重新打开后可以继续回复。</p>':`<form class="community-form" id="${prefix}-reply-form"><label>补充回复<textarea name="body" required maxlength="5000" rows="4" placeholder="补充问题细节或回复管理"></textarea></label><p class="community-form-error" role="alert"></p><div class="community-actions"><button type="submit" class="auth-btn">发送回复</button></div></form>`}`;
        el.querySelector('[data-delete-ticket]').onclick=event=>deleteRecord('tickets',id,event.currentTarget);
        el.querySelector('[data-thread-close]').onclick=()=>{el.hidden=true;activeTicket=null;};
        el.querySelectorAll('[data-thread-page]').forEach(button=>button.onclick=()=>openTicket(id,Number(button.dataset.threadPage)));
        el.querySelector('[data-ticket-status]').onclick=async event=>{
            const button=event.currentTarget,status=staff?$(prefix+'-thread-status').value:button.dataset.ticketStatus;
            if(!await popconfirm(button,'更新工单状态','确定将工单设为“'+labels[status]+'”吗？'))return;
            button.disabled=true;try{const result=await send('/tickets/'+id,{status},'PUT');showToast(result.message);await Promise.all([openTicket(id),loadTickets(pages.get(prefix+'-tickets')||1)]);}catch(error){showToast(error.message,{type:'error'});}finally{button.disabled=false;}
        };
        $(prefix+'-reply-form')?.addEventListener('submit',protectSubmit(async event=>{
            const form=event.currentTarget,errorEl=form.querySelector('.community-form-error');errorEl.textContent='';
            try{const result=await send('/tickets/'+id+'/messages',Object.fromEntries(new FormData(form)));showToast(result.message);await Promise.all([openTicket(id),loadTickets(pages.get(prefix+'-tickets')||1)]);}catch(error){errorEl.textContent=error.message;}
        }));
        el.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
    }
    async function loadNotifications(page=1){
        const el=$('player-notifications-list'),data=await loadSafely('notifications',el,()=>api('/notifications?page='+page));if(!data)return;
        if(!data.items.length)empty(el,'暂无消息。申请处理结果和工单回复会显示在这里。');
        else el.innerHTML=data.items.map(item=>`<article class="community-card community-notification ${item.is_read?'':'is-unread'}"><p>${escape(item.message)}</p><div class="community-row-head"><time>${escape(item.created_at)}</time><button type="button" class="auth-btn secondary" data-notification-target="${escape(item.target)}" data-target-id="${item.target_id}">查看详情</button></div></article>`).join('');
        pager('notifications',data);badge('player-unread-badge',data.unread);summary();
    }
    if(!staff){
        $('notifications-refresh').onclick=()=>loadNotifications(pages.get('notifications')||1);
        $('notifications-read').onclick=async()=>{try{const data=await send('/notifications/read',{},'PUT');showToast(data.message);loadNotifications(pages.get('notifications')||1);}catch(error){showToast(error.message,{type:'error'});}};
        $('player-notifications-list').addEventListener('click',event=>{const button=event.target.closest('[data-notification-target]');if(!button)return;navigate(button.dataset.notificationTarget);if(button.dataset.notificationTarget==='tickets')openTicket(Number(button.dataset.targetId));
            else api('/requests/'+button.dataset.targetId).then(async data=>{$('player-request-filter').value='';await loadRequests(data.page);const card=$('request-'+data.request.id);card?.scrollIntoView({behavior:'smooth',block:'center'});}).catch(error=>showToast(error.message,{type:'error'}));});
        loaders.set('notifications',loadNotifications);
    }
    const sectionLoaders={catalog:loadCatalog,requests:loadRequests,tickets:loadTickets,notifications:loadNotifications};
    return {load(section){summary();return sectionLoaders[section]?.(1);},summary,openTicket};
}
