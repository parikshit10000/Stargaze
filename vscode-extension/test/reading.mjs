// Read from here, focus dimming, the Aa sheet: driven in real Chromium against a stub companion.
// Run: npm run test:reading. Set SHOTS to a folder to keep pictures.
import {findChromium} from '../../tools/find-chromium.mjs'
import {spawn} from 'node:child_process'
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const js=fs.readFileSync(new URL('../inject/buttons.js',import.meta.url),'utf8').split('__SERVER__').join('http://127.0.0.1:9771')
const P=['The moon goes around the Earth once a month.','Same words twice.','The tide follows the moon and rises twice a day.','Same words twice.','Boats wait for the high tide.']
const html=`<!doctype html><meta charset=utf-8><style>body{background:#1e1e1e;color:#ddd;font:14px/1.5 "Segoe UI";margin:0;padding:24px 60px;--vscode-foreground:#ddd}form{position:fixed;bottom:20px;left:60px;right:60px;background:#2a2a2a;padding:12px;display:flex;justify-content:flex-end}</style>
<div data-testid="assistant-message">${P.map(x=>`<p>${x}</p>`).join('')}<ul><li>First thing to do</li><li>Second thing to do</li></ul><div class="assistantActions_x"><button class="copyResponseButton_x">Copy</button></div></div>
<div id="pane"><form><div role="textbox" aria-label="Message input" contenteditable></div><button type="submit" class="sendButton_x">Send</button></form></div><script>window.sid={value:undefined};document.querySelector('form').__reactFiber$x={memoizedProps:{},return:{memoizedProps:{session:{sessionId:sid}}}}</script><script>${js}</script>`
let opts={speed:1,length:'full',easyRead:false,focus:true,auto:true}, spoke=[], posts=[], state={state:'idle'}, words=[]
const own={}, auto=u=>own[u.split('chat=')[1]]??opts.auto
const srv=http.createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{r.setHeader('access-control-allow-origin','*')
 const u=q.url; if(u==='/'){r.setHeader('content-type','text/html');return r.end(html)}
 if(u.split('?')[0]==='/reading-options'){if(q.method==='OPTIONS'){r.setHeader('access-control-allow-headers','content-type');return r.end()}if(q.method==='POST'){if(!/json/.test(q.headers['content-type']||'')){r.statusCode=403;return r.end()}posts.push(b);const c=JSON.parse(b);if(c.chat&&'auto' in c){own[c.chat]=c.auto;delete c.auto}opts={...opts,...c};return r.end(JSON.stringify({...opts,auto:own[c.chat]??opts.auto}))}return r.end(JSON.stringify({...opts,auto:auto(u)||false}))}
 if(u==='/speak'){spoke.push(b);words=b.split(/\s+/).map((w,i)=>[w,i*.4,i*.4+.4]);state={playing:true,phase:'playing',chunk:0,chunks:1,t0:Date.now()/1000,pos:0,head:b.slice(0,300)};return r.end('ok')}
 if(u==='/stop'){state={state:'idle'};return r.end('ok')}
 if(u.split('?')[0]==='/status')return r.end(JSON.stringify({...state,auto:auto(u)}))
 if(u.startsWith('/words'))return r.end(JSON.stringify({words}))
 r.end('{}')})}).listen(9771)
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rd-'))
const p=spawn(findChromium(),['--headless','--window-size=900,640',`--user-data-dir=${dir}`,'--remote-debugging-port=9772','about:blank'],{stdio:'ignore'})
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); await sleep(3000)
const t=(await (await fetch('http://127.0.0.1:9772/json')).json()).find(x=>x.type==='page'), ws=new WebSocket(t.webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r)
let id=0; const errs=[]; const wait={}; ws.onmessage=e=>{const d=JSON.parse(e.data); if(wait[d.id])wait[d.id](d.result); if(d.method==='Runtime.exceptionThrown')errs.push(d.params.exceptionDetails.exception?.description)}
const call=(m,params={})=>new Promise(r=>{const i=++id;wait[i]=r;ws.send(JSON.stringify({id:i,method:m,params}))})
await call('Runtime.enable'); await call('Page.enable'); await call('Page.navigate',{url:'http://127.0.0.1:9771/'})
const ev=async x=>(await call('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true})).result?.value
for(let i=0;i<40&&!(await ev(`!!document.querySelector('.cra-aa')&&!!document.querySelector('.cra-msg')`));i++)await sleep(250)
if(!(await ev(`document.querySelectorAll('p').length`))){console.log('page not ready',await ev('location.href+document.body.innerHTML.slice(0,300)'),errs);await call('Browser.close').catch(()=>{});process.exit(2)}
const shot=async n=>process.env.SHOTS&&fs.writeFileSync(path.join(process.env.SHOTS,n),Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
const box=s=>ev(`(()=>{const b=${s}.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`)
const mouse=async([x,y],click)=>{await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await sleep(80);if(click)for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});await sleep(150)}
let bad=0; const ok=(n,c,x='')=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',n,c?'':x)}
await mouse(await box(`document.querySelectorAll('p')[3]`)); ok('speaker appears beside the paragraph',await ev(`getComputedStyle(document.querySelector('.cra-here')).display!=='none'`))
await shot('here.png'); await mouse(await box(`document.querySelector('.cra-here')`),true)
ok('reads from the SECOND of two same paragraphs',spoke[0]?.startsWith('Same words twice.')&&!spoke[0].includes('tide follows')&&spoke[0].includes('Boats'),spoke[0])
ok('no button text in the speech',!/Copy/.test(spoke[0]||''),spoke[0])
await sleep(1500); ok('dims the rest, keeps the read one bright',await ev(`(()=>{const all=[...document.querySelectorAll('p,li')],lit=all.filter(x=>getComputedStyle(x).opacity==='1');return lit.length===1&&lit[0].hasAttribute('data-cra-now')&&all.indexOf(lit[0])>=3&&all.filter(x=>getComputedStyle(x).opacity==='0.5').length===all.length-1})()`),await ev(`[...document.querySelectorAll('p')].map(x=>getComputedStyle(x).opacity).join()`))
await shot('focus.png'); // a short block whose words also turn up inside an earlier sentence
await ev(`(()=>{const p=document.createElement('p');p.id='moon';p.textContent='The moon';document.querySelectorAll('p')[2].after(p)})()`); await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5})
const kept=spoke.length; await mouse(await box(`document.querySelector('#moon')`)); await mouse(await box(`document.querySelector('.cra-here')`),true)
ok('words used earlier in a sentence do not move the start',spoke[kept]?.startsWith('The moon\n\nSame words'),spoke[kept]); await sleep(900)
await mouse(await box(`document.querySelector('.cra-aa')`),true); ok('Aa opens the sheet',await ev(`document.querySelectorAll('.cra-sheet .cra-opt').length`)===10)
await mouse(await box(`[...document.querySelectorAll('.cra-opt')].find(x=>x.textContent.startsWith('1.5'))`),true); await sleep(300)
ok('speed is saved',opts.speed===1.5); ok('new speed restarts from the paragraph being read',spoke.length===3&&/^(The moon|Same words|Boats)/.test(spoke[2]),JSON.stringify(spoke))
await mouse(await box(`[...document.querySelectorAll('.cra-opt')].find(x=>x.textContent==='Easy read')`),true); await sleep(300); ok('easy read is on',await ev(`document.body.hasAttribute('data-cra-easy')`)); await shot('easy.png')
opts.auto=false; await ev(`document.querySelector('.cra-aa').click()`); await ev(`document.querySelector('.cra-aa').click()`); await sleep(400); ok('Short / All is off while auto-read is off',await ev(`[...document.querySelectorAll('.cra-opt')].filter(x=>x.disabled).length`)===2)
await mouse([5,5],true); ok('a click outside closes the sheet',await ev(`!document.querySelector('.cra-sheet')`))
opts.auto=true; await sleep(3500)
{const sw=`document.querySelector('.cra-always')`,on=`${sw}.getAttribute('aria-checked')`; ok('always read shows on',await ev(on)==='true'); await shot('always-on.png')
await mouse(await box(sw),true); await sleep(200); ok('a new chat waits for its id',!('a' in own)&&await ev(on)==='false'); await ev(`sid.value='a'`); await sleep(2500)
ok('one click stops reading this chat, not the others',own.a===false&&opts.auto===true&&await ev(on)==='false'); await shot('always-off.png')
await mouse(await box(sw),true); await sleep(300); ok('and one click brings it back',own.a===true&&await ev(on)==='true')
own.b=false; await ev(`sid.value='b'`); await sleep(4500); ok('another chat in the same tab shows its own',await ev(on)==='false'); await ev(`sid.value='a'`); await sleep(2500); ok('and back',await ev(on)==='true')}
// a highlighted part is never read past its end by a change of speed
await ev(`(()=>{const p=document.querySelectorAll('p'),r=document.createRange();r.setStart(p[0].firstChild,0);r.setEnd(p[0].firstChild,p[0].textContent.length);const s=getSelection();s.removeAllRanges();s.addRange(r)})()`)
state={state:'idle'}; await sleep(2200); await ev(`document.querySelector('.cra-composer').click()`); await sleep(1300); const said=spoke.length
await ev(`document.querySelector('.cra-aa').click()`); await ev(`[...document.querySelectorAll('.cra-opt')].find(x=>x.textContent.startsWith('0.75')).click()`); await sleep(400)
ok('highlighted text: a new speed does not read more',spoke[said-1]===P[0]&&spoke.length===said,JSON.stringify(spoke.slice(said-1)))
// the voice moves on to another chat's reply: this one is no longer dimmed
state={...state,head:'Something said in quite another chat, about bread and butter.'}; await sleep(1500)
ok('dimming ends when the voice moves to another chat',await ev(`!document.querySelector('[data-cra-focus="on"]')`))
await call('Emulation.setDeviceMetricsOverride',{width:320,height:600,deviceScaleFactor:1,mobile:false}); await ev(`document.querySelector('.cra-sheet')&&document.querySelector('.cra-aa').click()`); await ev(`document.querySelector('.cra-aa').click()`); await sleep(200)
ok('the sheet fits a 320 px panel',await ev(`(()=>{const b=document.querySelector('.cra-sheet').getBoundingClientRect();return b.left>=0&&b.right<=320})()`)); await shot('narrow.png')
state={state:'idle'}; await sleep(2200); ok('dimming is gone after the reading',await ev(`!document.querySelector('[data-cra-focus],[data-cra-now]')`)); ok('no page errors',!errs.length,errs.join())
console.log(bad?bad+' failed':'all passed'); await call('Browser.close').catch(()=>{}); process.exit(bad?1:0)
