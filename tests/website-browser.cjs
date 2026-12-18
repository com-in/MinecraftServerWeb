const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const http=require('node:http');const {execFile}=require('node:child_process');const assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname, '..', 'public');const browser='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
 if(!fs.existsSync(browser))throw Error('Microsoft Edge is required for this optional browser check');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'gcmc-website-ui-'));
 const admin=fs.readFileSync(path.join(root,'admin.html'),'utf8');const form=admin.slice(admin.indexOf('<div id="sub-website"'),admin.indexOf('<!-- SMTP 邮件配置 -->')).replace('style="display:none;"','');
 let saved;const config={pingAddress:'fixture.example.com:25566',downloadTitle:'客户端中心',downloadSubtitle:'示例内容',cards:[{title:'示例整合包',badge:'最新',description:'第一行\n第二行 <img src=x onerror=alert(1)>',buttonText:'下载客户端',url:'https://example.com/client.zip'}]};
 const html=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/css/style.css"><link rel="stylesheet" href="/css/admin.css"><link rel="stylesheet" href="/css/workspace.css"></head><body class="workspace-page"><main style="max-width:800px;margin:2rem auto;padding:1rem">${form}<h1 id="download-page-title"></h1><p id="download-page-subtitle"></p><div class="download-list"></div></main><script type="module">
 import {initWebsiteEditor,initDownloadContent} from '/js/website.js';
 try {const load=initWebsiteEditor();await load();document.getElementById('website-add-card').click();const rows=document.querySelectorAll('#website-cards fieldset');rows[1].querySelector('[name=url]').value='https://example.com/second.zip';document.getElementById('website-content-form').requestSubmit();await new Promise(r=>setTimeout(r,300));await initDownloadContent();document.body.dataset.result=JSON.stringify({rows:rows.length,title:document.getElementById('download-page-title').textContent,cards:document.querySelectorAll('.download-card').length,injected:document.querySelectorAll('.download-card-note img').length,text:document.querySelector('.download-card-note').textContent});}catch(error){document.body.dataset.error=error.message;}
 </script></body></html>`;
 const server=http.createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/') {res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);}
  if(pathname==='/api/csrf-token'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({csrfToken:'fixture'}));}
  if(['/api/admin/website','/api/website'].includes(pathname)){
   res.setHeader('Content-Type','application/json');if(req.method==='PUT'){let raw='';for await(const part of req)raw+=part;saved=JSON.parse(raw);return res.end(JSON.stringify({message:'saved'}));}return res.end(JSON.stringify(config));
  }
  if(/^\/(js|css)\/[a-z-]+\.(js|css)$/.test(pathname)){const file=path.join(root,pathname);res.setHeader('Content-Type',pathname.endsWith('.js')?'text/javascript':'text/css');return res.end(fs.readFileSync(file));}res.writeHead(404);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const output=await new Promise((resolve,reject)=>execFile(browser,['--headless','--disable-gpu','--no-first-run','--virtual-time-budget=4000','--window-size=1000,1000','--user-data-dir='+path.join(temp,'profile'),'--dump-dom','http://127.0.0.1:'+server.address().port],{windowsHide:true,maxBuffer:4*1024*1024,timeout:30000},(err,stdout)=>err?reject(err):resolve(stdout)));
  assert.ok(!output.includes('data-error='));const match=output.match(/data-result="([^"]+)"/);assert.ok(match,'browser did not finish');const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  assert.equal(result.rows,2);assert.equal(result.cards,1);assert.equal(result.injected,0);assert.equal(result.title,'客户端中心');assert.ok(result.text.includes('<img'));assert.equal(saved.cards.length,2);assert.equal(saved.pingAddress,config.pingAddress);console.log('PASS real browser: card editor adds and saves, public page renders content and treats markup as text');
 } finally {await new Promise(resolve=>server.close(resolve));/* Browser profile retained in OS temp, avoiding deletion of files held by Edge. */}
})().catch(err=>{console.error(err);process.exitCode=1;});
