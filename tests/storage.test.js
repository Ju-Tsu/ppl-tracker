// Хранилище в облаке Telegram: адрес сервера переживает перезапуск, сбой облака не затирает данные,
// старый формат блобов читается, прерванная запись не портит прежнюю версию.
const {JSDOM}=require('jsdom');const fs=require('fs');const path=require('path');const assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8').replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>','');
const page=html.replace(/<script>\n\{([\s\S]*)\}\n<\/script>/,(m,b)=>'<script>'+b+'</script>');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Облако Telegram: общее между «запусками»; можно заставить падать чтение или обрывать запись.
function cloud(){
  const db={};const c={db,failGet:false,setsLeft:Infinity};
  c.api={
    getItem:(k,cb)=>setTimeout(()=>c.failGet?cb('NETWORK'):cb(null,db[k]||''),1),
    getItems:(ks,cb)=>setTimeout(()=>c.failGet?cb('NETWORK'):cb(null,Object.fromEntries(ks.map(k=>[k,db[k]||'']))),1),
    setItem:(k,v,cb)=>setTimeout(()=>{if(c.setsLeft--<=0)return;db[k]=v;cb&&cb(null,true)},1),
    getKeys:cb=>setTimeout(()=>c.failGet?cb('NETWORK'):cb(null,Object.keys(db)),1),
    removeItems:(ks,cb)=>setTimeout(()=>{ks.forEach(k=>delete db[k]);cb&&cb(null,true)},1),
  };
  return c;
}
function boot(c,hash='settings'){
  const dom=new JSDOM(page,{runScripts:'dangerously',pretendToBeVisual:true,url:'https://x.test/#'+hash,beforeParse(w){
    w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};
    w.Telegram={WebApp:{initData:'x',initDataUnsafe:{},isVersionAtLeast:()=>true,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},setBottomBarColor(){},disableVerticalSwipes(){},
      HapticFeedback:{impactOccurred(){},notificationOccurred(){},selectionChanged(){}},BackButton:{show(){},hide(){},onClick(){},offClick(){}},CloudStorage:c.api}};
  }});
  return dom.window;
}
const input=(w,sel,v)=>{const e=w.document.querySelector(sel);e.value=v;e.dispatchEvent(new w.Event('input',{bubbles:true}))};

(async()=>{
  // 1) Новый пользователь: адрес по умолчанию уже стоит
  const c=cloud();let w=boot(c);await sleep(200);
  assert.strictEqual(w.document.querySelector('#apiurl').value,'https://ppl-coach.ju-tsu.workers.dev');

  // 2) Ввёл свой адрес и сразу свернул приложение — сохранилось
  input(w,'#apiurl','https://my.example.dev');
  w.document.dispatchEvent(new w.Event('visibilitychange'));Object.defineProperty(w.document,'visibilityState',{value:'hidden',configurable:true});
  w.document.dispatchEvent(new w.Event('visibilitychange'));await sleep(100);
  w=boot(c);await sleep(200);
  assert.strictEqual(w.document.querySelector('#apiurl').value,'https://my.example.dev','адрес пережил перезапуск');
  console.log('core key:',c.db.core);

  // 3) Облако не ответило при запуске — данные не затираются, показано предупреждение
  const before=JSON.stringify(c.db);c.failGet=true;
  w=boot(c);await sleep(200);
  assert.ok(w.document.querySelector('#app').textContent.includes('не загрузились'));
  input(w,'#apiurl','https://other.dev');await sleep(400);
  c.failGet=false;assert.strictEqual(JSON.stringify(c.db),before,'облако не тронуто');
  w=boot(c);await sleep(200);
  assert.strictEqual(w.document.querySelector('#apiurl').value,'https://my.example.dev');

  // 4) Запись оборвалась на середине — прежняя версия читается целиком
  w.eval("state.settings.rest=240;state.program[0].name='X'.repeat(5000)");c.setsLeft=1;w.eval('saveCore(0)');await sleep(200);
  c.setsLeft=Infinity;w=boot(c);await sleep(200);
  assert.strictEqual(w.eval('state.settings.api'),'https://my.example.dev','после обрыва записи данные целы');
  assert.notStrictEqual(w.eval('state.settings.rest'),240);

  // 5) Старый формат (core = число кусков) читается и при следующей записи переводится в новый
  const c2=cloud();const old=JSON.stringify({v:2,settings:{rest:90,days:6,api:'https://legacy.dev',goals:{kcal:2000,p:150,f:140,c:20}},program:[{id:'a',name:'A',items:[]}],custom:[],anchor:null,foods:[]});
  c2.db.core='2';c2.db.core_0=old.slice(0,50);c2.db.core_1=old.slice(50);
  w=boot(c2);await sleep(200);
  assert.strictEqual(w.document.querySelector('#apiurl').value,'https://legacy.dev');
  input(w,'#apiurl','https://new.dev');await sleep(300);
  assert.ok(c2.db.core.includes('.')&&!('core_0' in c2.db)&&!('core_1' in c2.db),'старые куски удалены');
  console.log('storage tests: OK');process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
