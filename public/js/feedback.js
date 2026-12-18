let styled=false;
function ensureFeedbackStyle(){
    if(styled)return;styled=true;
    const style=document.createElement('style');
    style.textContent=`
    :root{--feedback-surface:var(--light-surface,#fff);--feedback-text:var(--light-text,#233b30);--feedback-muted:var(--light-text-secondary,#63736a);--feedback-line:var(--light-border,#dde5db);--feedback-accent:var(--light-accent,#286449);--feedback-soft:rgba(40,100,73,.1);--feedback-danger:#a53437}
    html.dark-theme{--feedback-surface:var(--dark-surface,#1c2c23);--feedback-text:var(--dark-text,#eef3e9);--feedback-muted:var(--dark-text-secondary,#b0b0b0);--feedback-line:var(--dark-border,#354a3d);--feedback-accent:var(--dark-accent,#a8d5bb);--feedback-soft:rgba(168,213,187,.1);--feedback-danger:#f2a0a4}
    .ui-toast-stack{position:fixed;right:20px;top:85px;z-index:2300;display:grid;justify-items:end;gap:.65rem;max-width:min(420px,calc(100vw - 32px));pointer-events:none}
    .ctmc-toast{width:fit-content;max-width:100%;text-align:left;letter-spacing:normal;display:flex;gap:.8rem;align-items:flex-start;position:static!important;background:var(--feedback-surface)!important;color:var(--feedback-text)!important;border:1px solid var(--feedback-line);border-left:4px solid var(--feedback-accent);border-radius:.85rem!important;padding:.95rem 1rem!important;box-shadow:0 12px 36px #0002;white-space:pre-line;overflow-wrap:anywhere;pointer-events:auto;animation:feedback-in .18s ease-out!important;font:inherit;font-size:.9rem}
    .ctmc-toast.error{border-left-color:var(--feedback-danger)}.ui-toast-icon{color:var(--feedback-accent);font-weight:700}.ctmc-toast.error .ui-toast-icon{color:var(--feedback-danger)}.ui-toast-close{border:0;background:transparent;color:var(--feedback-muted);cursor:pointer;flex:0 0 auto;margin:0;padding:0 .25rem;font-size:1.1rem;line-height:1.3}.ui-toast-message{flex:0 1 auto;min-width:0;white-space:pre-line}
    .ui-dialog-mask{position:fixed;inset:0;z-index:2200;background:rgba(10,22,16,.48);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:1rem}
    .ui-dialog{display:block;height:auto;min-height:0;text-align:left;letter-spacing:normal;width:100%;max-width:430px;max-height:calc(100dvh - 2rem);overflow:auto;padding:1.6rem;border:1px solid var(--feedback-line);border-radius:1.15rem;background:var(--feedback-surface);color:var(--feedback-text);box-shadow:0 24px 80px #0004;animation:feedback-in .16s ease-out}
    .ui-dialog h2{font-size:1.15rem;margin:0 0 .8rem;color:var(--feedback-text)}.ui-dialog p{font-size:.9rem;line-height:1.8;color:var(--feedback-muted);white-space:pre-line;overflow-wrap:anywhere;margin:0 0 1.2rem}
    .ui-dialog input{box-sizing:border-box;width:100%;padding:.75rem .85rem;color:var(--feedback-text);background:var(--feedback-soft);border:1px solid var(--feedback-line);border-radius:.65rem;font:inherit;margin-bottom:1rem}
    .ui-dialog-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:.6rem;margin:0;padding:0}.ui-dialog button{flex:0 0 auto;width:auto;min-width:4.5rem;margin:0;white-space:nowrap;text-align:center;letter-spacing:normal;line-height:1.4;font:inherit;font-size:.9rem;font-weight:600;border-radius:.6rem;padding:.65rem 1rem;cursor:pointer;border:1px solid var(--feedback-line);background:transparent;color:var(--feedback-text)}.ui-dialog .ui-confirm{background:var(--feedback-accent);border-color:var(--feedback-accent);color:var(--light-surface,#fff)}html.dark-theme .ui-dialog .ui-confirm{color:var(--dark-bg,#121d18)}.ui-dialog .ui-confirm.ui-danger{background:var(--feedback-soft);color:var(--feedback-danger);border-color:var(--feedback-danger)}
    html.dark-theme .ui-dialog .ui-confirm.ui-danger{color:var(--feedback-danger)}
    .ui-popconfirm{position:fixed;max-width:min(360px,calc(100vw - 2rem))}.ui-dialog :focus-visible{outline:3px solid var(--feedback-accent);outline-offset:3px}
    @keyframes feedback-in{from{transform:translateY(-8px);opacity:0}to{transform:translateY(0);opacity:1}}@media(prefers-reduced-motion:reduce){.ui-dialog,.ctmc-toast{animation:none!important}}
    `;
    document.head.append(style);
}
export function showToast(message,{type='success',duration=3500}={}){
    ensureFeedbackStyle();
    let stack=document.querySelector('.ui-toast-stack');
    if(!stack){stack=document.createElement('div');stack.className='ui-toast-stack';document.body.append(stack);}
    if(stack.children.length>=4)stack.firstElementChild.remove();
    const toast=document.createElement('div');toast.className='ctmc-toast'+(type==='error'?' error':'');toast.setAttribute('role',type==='error'?'alert':'status');
    const icon=document.createElement('span');icon.className='ui-toast-icon';icon.textContent=type==='error'?'!':'✓';icon.setAttribute('aria-hidden','true');
    const body=document.createElement('span');body.className='ui-toast-message';body.textContent=message;
    const close=document.createElement('button');close.className='ui-toast-close';close.type='button';close.textContent='×';close.setAttribute('aria-label','关闭提示');close.onclick=()=>toast.remove();
    toast.append(icon,body,close);stack.append(toast);setTimeout(()=>toast.remove(),duration);
}
let dialogTail=Promise.resolve();
function ask(options){
    ensureFeedbackStyle();
    const show=()=>new Promise(resolve=>{
        const previous=document.activeElement;
        const mask=document.createElement('div');mask.className='ui-dialog-mask';
        const panel=document.createElement('form');panel.className='ui-dialog';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');
        const id='ui-dialog-'+Date.now();
        const title=document.createElement('h2');title.id=id;title.textContent=options.title;panel.setAttribute('aria-labelledby',id);
        const message=document.createElement('p');message.id=id+'-message';message.textContent=options.message;panel.setAttribute('aria-describedby',message.id);
        panel.append(title,message);
        let input;
        if(options.input){input=document.createElement('input');input.type='text';input.value=options.value||'';input.maxLength=2000;input.setAttribute('aria-label',options.title);panel.append(input);}
        const actions=document.createElement('div');actions.className='ui-dialog-actions';
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';
        const confirm=document.createElement('button');confirm.type='submit';confirm.className='ui-confirm'+(options.danger?' ui-danger':'');confirm.textContent=options.confirmText||'确认';actions.append(cancel,confirm);panel.append(actions);mask.append(panel);document.body.append(mask);
        if(options.anchor?.isConnected){const rect=options.anchor.getBoundingClientRect();panel.classList.add('ui-popconfirm');panel.style.left=Math.max(16,Math.min(rect.left,innerWidth-376))+'px';panel.style.top=Math.max(16,Math.min(rect.bottom+10,innerHeight-panel.offsetHeight-16))+'px';}
        const priorOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
        function finish(value){document.removeEventListener('keydown',onKey,true);mask.remove();document.body.style.overflow=priorOverflow;if(previous?.isConnected)previous.focus();resolve(value);}
        function onKey(event){
            if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();finish(options.input?null:false);return;}
            if(event.key==='Tab'){const controls=[...panel.querySelectorAll('input,button')];const first=controls[0],last=controls[controls.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}event.stopImmediatePropagation();}
        }
        document.addEventListener('keydown',onKey,true);
        cancel.onclick=()=>finish(options.input?null:false);mask.onclick=event=>{if(event.target===mask)finish(options.input?null:false);};
        panel.onsubmit=event=>{event.preventDefault();finish(input?input.value.trim():true);};
        (input||cancel).focus();
    });
    const result=dialogTail.then(show,show);dialogTail=result.catch(()=>{});return result;
}
function lockedAsk(options){
    const trigger=options.anchor||document.activeElement;
    const lockable=trigger?.dataset&&['BUTTON','INPUT','A'].includes(trigger.tagName);
    if(lockable&&trigger.dataset.uiConfirming==='true')return Promise.resolve(options.input?null:false);
    const disabled=trigger?.disabled;
    if(lockable){trigger.dataset.uiConfirming='true';if('disabled' in trigger)trigger.disabled=true;}
    return ask(options).finally(()=>{if(lockable){delete trigger.dataset.uiConfirming;if('disabled' in trigger)trigger.disabled=disabled;setTimeout(()=>{if(trigger.isConnected&&!trigger.disabled&&!document.querySelector('.ui-dialog-mask'))trigger.focus();},0);}});
}
export function confirmAction(title,message,danger=false,anchor=null){return lockedAsk({title,message,danger,anchor});}
export function promptAction(title,message,value=''){return lockedAsk({title,message,input:true,value});}
export function popconfirm(anchor,title,message,danger=false){return lockedAsk({anchor,title,message,danger});}

ensureFeedbackStyle();
