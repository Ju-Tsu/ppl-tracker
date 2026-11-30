// Самообновление: устаревшая страница из кэша Telegram перезагружается один раз, свежая — нет.
const {JSDOM,VirtualConsole}=require('jsdom');const fs=require('fs');const path=require('path');const assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8').replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>','');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function boot(served){
  const calls=[];const vc=new VirtualConsole();
  const dom=new JSDOM(html,{runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,url:'https://x.test/app/#tgWebAppData=abc&tgWebAppVersion=8.0',beforeParse(w){
    w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};
    const db={};w.Telegram={WebApp:{initData:'x',initDataUnsafe:{},isVersionAtLeast:()=>true,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},setBottomBarColor(){},disableVerticalSwipes(){},
      HapticFeedback:{impactOccurred(){},notificationOccurred(){},selectionChanged(){}},BackButton:{show(){},hide(){},onClick(){},offClick(){}},
      CloudStorage:{getItem:(k,cb)=>cb(null,db[k]||''),getItems:(ks,cb)=>cb(null,Object.fromEntries(ks.map(k=>[k,db[k]||'']))),setItem:(k,v,cb)=>{db[k]=v;cb&&cb(null,true)},getKeys:cb=>cb(null,Object.keys(db)),removeItems:(ks,cb)=>{ks.forEach(k=>delete db[k]);cb&&cb(null,true)}}}};
    w.fetch=async(u,o)=>{calls.push({u,o});return {ok:true,text:async()=>served}};
  }});
  return {w:dom.window,calls};
}
(async()=>{
  let {w,calls}=boot(html);await sleep(300);
  assert.strictEqual(calls.length,1);assert.ok(calls[0].u.startsWith('/app/?nc='));assert.strictEqual(calls[0].o.cache,'no-store');
  assert.strictEqual(w.sessionStorage.getItem('ppl:upd'),null,'свежая версия — без перезагрузки');
  ({w,calls}=boot(html.replace('Расти по цифрам','Расти по цифрам!')));await sleep(300);
  assert.ok(w.sessionStorage.getItem('ppl:upd'),'устаревшая версия — перезагрузка');
  console.log('update tests: OK');process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
