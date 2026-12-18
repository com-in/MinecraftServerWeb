import { authFetch } from './auth.js';
import { showToast, confirmAction } from './feedback.js';
const element = (tag, text, className) => {const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
export async function initDownloadContent() {
    const list=document.querySelector('.download-list');if(!list)return;
    try {
        const inline = document.getElementById('website-config');
        let config;
        if (inline) config = JSON.parse(inline.textContent);
        else {
            const response = await fetch('/api/website',{cache:'no-store', signal:AbortSignal.timeout(5000)});
            if (!response.ok) throw new Error();
            config = await response.json();
        }
        document.getElementById('download-page-title').textContent=config.downloadTitle;
        document.getElementById('download-page-subtitle').textContent=config.downloadSubtitle;
        const cards=config.cards.map(card=>{
            const article=element('article',undefined,'download-card');
            const icon=element('div',undefined,'download-card-icon');icon.setAttribute('aria-hidden','true');const image=element('img');image.src='images/mc-items/golden_carrot.png';image.alt='';image.width=56;image.height=56;icon.append(image);
            const body=element('div',undefined,'download-card-body'),head=element('div',undefined,'download-card-head');
            head.append(element('h2',card.title,'download-card-title'));if(card.badge)head.append(element('span',card.badge,'badge badge-official'));
            const description=element('p',card.description,'download-card-note');description.style.whiteSpace='pre-line';
            const actions=element('div',undefined,'download-card-actions'),link=element('a',card.buttonText,'btn btn-primary');
            const url=new URL(card.url);if(!['http:','https:'].includes(url.protocol))throw new Error();
            link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';actions.append(link);body.append(head,description,actions);article.append(icon,body);return article;
        });
        list.replaceChildren(...cards);
        if(!cards.length)list.append(element('p','整合包内容暂未发布，请稍后查看。'));
    } catch { showToast('暂时无法加载最新整合包内容，当前显示默认内容',{type:'error'}); }
}
export function initWebsiteEditor() {
    const form=document.getElementById('website-content-form');
    const list=document.getElementById('website-cards');
    let loaded=false,loading=false,saving=false;
    const inputFields=['pingAddress','downloadTitle','downloadSubtitle'];
    function renderCard(card={title:'新整合包',badge:'',description:'',buttonText:'下载',url:''}) {
        const fieldset=element('fieldset');fieldset.style.cssText='border:1px solid var(--ws-line);border-radius:.75rem;padding:1rem;margin:1rem 0;min-width:0';
        fieldset.append(element('legend','整合包卡片'));
        for(const [key,label,max] of [['title','标题',100],['badge','标签（可选）',30],['description','说明（可换行）',3000],['buttonText','按钮文字',50],['url','按钮链接（HTTP/HTTPS）',2000]]) {
            const row=element('label',undefined,'modal-row');row.style.display='block';row.append(element('span',label));
            const input=element(key==='description'?'textarea':'input');input.name=key;input.value=card[key]||'';input.maxLength=max;input.required=['title','buttonText','url'].includes(key);if(key==='url')input.type='url';input.style.cssText='display:block;width:100%;padding:.65rem;border:1px solid var(--ws-line);border-radius:.5rem;color:var(--ws-text);background:var(--ws-surface)';if(key==='description')input.rows=3;
            row.append(input);fieldset.append(row);
        }
        const actions=element('div',undefined,'admin-toolbar');
        for(const [text,act] of [['上移',()=>{if(fieldset.previousElementSibling)list.insertBefore(fieldset,fieldset.previousElementSibling);} ],['下移',()=>{if(fieldset.nextElementSibling)list.insertBefore(fieldset.nextElementSibling,fieldset);} ],['删除',async()=>{if(await confirmAction('删除卡片','保存后此卡片将从下载页移除，继续吗？',true))fieldset.remove();}]]) {
            const button=element('button',text,'auth-btn secondary');button.type='button';button.onclick=act;actions.append(button);
        }
        fieldset.append(actions);list.append(fieldset);
    }
    async function load() {
        if(loading||saving)return;loading=true;loaded=false;form.querySelector('[type=submit]').disabled=true;
        try {
            const config=await authFetch('/api/admin/website');
            for(const key of inputFields)form.elements[key].value=config[key];
            list.replaceChildren();config.cards.forEach(renderCard);loaded=true;
        } catch(err){showToast(err.message,{type:'error'});}
        finally {loading=false;form.querySelector('[type=submit]').disabled=!loaded;}
    }
    document.getElementById('website-add-card').onclick=()=>{if(!loaded||saving)return;if(list.children.length>=20)return showToast('最多 20 张卡片',{type:'error'});renderCard();};
    document.getElementById('website-reload').onclick=load;
    form.onsubmit=async event=>{
        event.preventDefault();if(!loaded||saving)return;
        const content=Object.fromEntries(inputFields.map(key=>[key,form.elements[key].value]));
        content.cards=[...list.children].map(card=>Object.fromEntries([...card.querySelectorAll('[name]')].map(input=>[input.name,input.value])));
        saving=true;const controls=[...form.querySelectorAll('button,input,textarea')];controls.forEach(node=>node.disabled=true);
        try {await authFetch('/api/admin/website',{method:'PUT',body:JSON.stringify(content)});showToast('已保存，刷新前台页面即可看到更新');}
        catch(err){showToast(err.message,{type:'error'});}
        finally{saving=false;controls.forEach(node=>node.disabled=false);}
    };
    return load;
}
