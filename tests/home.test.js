// Полноэкранный режим на телефоне. Иконка на экране «Домой»: кнопка в настройках по статусу Telegram, нажатие зовёт addToHomeScreen.
const {JSDOM,VirtualConsole}=require('jsdom');const fs=require('fs');const path=require('path');const assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8').replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>','');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function boot(status,ver=true,platform='ios'){
  const t={adds:0,ev:{},fs:0};
  const dom=new JSDOM(html,{runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:new VirtualConsole(),url:'https://x.test/app/#settings',beforeParse(w){
    w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};
    const db={};w.Telegram={WebApp:{initData:'x',initDataUnsafe:{},isVersionAtLeast:v=>ver||parseFloat(v)<8,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},setBottomBarColor(){},disableVerticalSwipes(){},
      platform,isFullscreen:false,requestFullscreen(){t.fs++},checkHomeScreenStatus:cb=>setTimeout(()=>cb(status),20),addToHomeScreen(){t.adds++},onEvent(n,f){t.ev[n]=f},
      HapticFeedback:{impactOccurred(){},notificationOccurred(){},selectionChanged(){}},BackButton:{show(){},hide(){},onClick(){},offClick(){}},
      CloudStorage:{getItem:(k,cb)=>cb(null,db[k]||''),getItems:(ks,cb)=>cb(null,Object.fromEntries(ks.map(k=>[k,db[k]||'']))),setItem:(k,v,cb)=>{db[k]=v;cb&&cb(null,true)},getKeys:cb=>cb(null,Object.keys(db)),removeItems:(ks,cb)=>{ks.forEach(k=>delete db[k]);cb&&cb(null,true)}}}};
    w.fetch=async()=>({ok:true,text:async()=>html,json:async()=>({})});
  }});
  return {w:dom.window,t};
}
const btn=w=>w.document.querySelector('[data-act="homeadd"]');
(async()=>{
  let {w,t}=boot('missed');await sleep(300);
  assert.ok(btn(w),'кнопка есть, если иконки нет');
  btn(w).click();await sleep(50);assert.strictEqual(t.adds,1,'addToHomeScreen вызван');
  t.ev.homeScreenAdded();await sleep(50);
  assert.ok(!btn(w),'после добавления кнопка скрыта');assert.ok(w.document.querySelector('#app').textContent.includes('Иконка уже добавлена'));
  assert.strictEqual(t.fs,1,'на телефоне — полноэкранный режим');
  ({t}=boot('missed',true,'tdesktop'));await sleep(100);assert.strictEqual(t.fs,0,'на компьютере — без полноэкранного');
  ({t}=boot('missed',false,'android'));await sleep(100);assert.strictEqual(t.fs,0,'старый Telegram — без полноэкранного');
  ({w}=boot('unknown'));await sleep(300);assert.ok(btn(w),'unknown — можно добавить');
  ({w}=boot('unsupported'));await sleep(300);assert.ok(!btn(w)&&!w.document.querySelector('#app').textContent.includes('экране «Домой»'),'не поддерживается — блока нет');
  ({w}=boot('missed',false));await sleep(300);assert.ok(!btn(w),'старый Telegram (<8.0) — блока нет');
  console.log('home.test OK');process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
