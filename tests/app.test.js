const {JSDOM}=require('jsdom');const fs=require('fs');
const html=fs.readFileSync(require('path').join(__dirname,'..','index.html'),'utf8').replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>','');
const dom=new JSDOM(html,{runScripts:'dangerously',pretendToBeVisual:true,url:'https://x.test/'});
const w=dom.window,d=w.document;w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const click=s=>{const e=typeof s==='string'?d.querySelector(s):s;if(!e)throw new Error('no '+s);e.click()};
const txt=s=>(d.querySelector(s)||{}).textContent?.replace(/\s+/g,' ').trim();
(async()=>{
 await sleep(300);
 console.log('welcome:',txt('.wel h1'),'| nav hidden:',d.body.classList.contains('welcome'));
 click('[data-act=welgo]');await sleep(50);
 console.log('after welcome hash:',w.location.hash);
 console.log('coach:',txt('.coach .ch'),'|',txt('.coach .cp'));
 console.log('days:',[...d.querySelectorAll('.day h2')].map(e=>e.textContent).join(', '));
 // import v1 backup from Claude tracker
 const v1=JSON.parse(fs.readFileSync(require('path').join(__dirname,'fixture-v1.json'),'utf8'));
 w.location.hash='settings';await sleep(50);
 click('[data-act=importopen]');d.querySelector('#imp').value=JSON.stringify(v1);click('[data-act=importdo]');await sleep(100);
 console.log('toast:',txt('#toast'));
 w.location.hash='history';await sleep(50);console.log('history items:',d.querySelectorAll('details.hs').length,txt('.tile'));
 // food
 w.location.hash='food';await sleep(50);
 click('[data-act=fprod]');click('[data-act=fpick][data-id=sf0]');const g=d.querySelector('#fg');g.value='150';g.dispatchEvent(new w.Event('input',{bubbles:true}));console.log('grams calc:',txt('#fgres'));
 click('[data-act=faddg]');await sleep(20);
 click('[data-act=fman]');d.querySelector('#en').value='Протеин';d.querySelector('#eg').value='30';d.querySelector('#ek').value='111';d.querySelector('#ep').value='25';d.querySelector('#esv').checked=true;click('[data-act=fsave]');await sleep(20);
 console.log('food kc:',txt('.kc'),'| entries',d.querySelectorAll('.fe').length,'| macros',txt('.macros'));
 await sleep(1200);
 const keys=Object.keys(w.localStorage).filter(k=>k.startsWith('ppl:'));console.log('storage keys:',keys.join(' '));
 // reload from storage
 const ls={};keys.forEach(k=>ls[k]=w.localStorage.getItem(k));
 const dom2=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true,url:'https://x.test/#food'});
 Object.entries(ls).forEach(([k,v])=>dom2.window.localStorage.setItem(k,v));
 dom2.window.ResizeObserver=class{observe(){}disconnect(){}};
 const sc=html.match(/<script>([\s\S]*?)<\/script>/g).pop().replace(/<\/?script>/g,'');dom2.window.eval(sc);
 await sleep(300);console.log('after reload food:',dom2.window.document.querySelector('.kc').textContent.replace(/\s+/g,' '),'| prods',dom2.window.eval('1'));
 dom2.window.location.hash='history';await sleep(50);console.log('reload history:',dom2.window.document.querySelectorAll('details.hs').length);
 dom2.window.location.hash='program';await sleep(50);console.log('reload coach:',dom2.window.document.querySelector('.coach .ch').textContent);
 // workout flow
 w.location.hash='program';await sleep(50);click(d.querySelectorAll('[data-act=start]')[1]);await sleep(50);
 console.log('workout:',txt('.wh h1'),'| first prev',txt('.prev'));
 click('[data-act=chk]');await sleep(20);console.log('done rows',d.querySelectorAll('tr.done').length,'rest',!d.querySelector('#rest').hidden);
 click('[data-act=finish]');await sleep(20);click('[data-act=askok]');await sleep(50);console.log('after finish hash',w.location.hash,'hist',d.querySelectorAll('details.hs').length);
 w.location.hash='library';await sleep(50);console.log('lib items',d.querySelectorAll('.li').length);
 process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
w.addEventListener('error',e=>console.error('PAGE ERR',e.message));
