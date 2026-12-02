// Хранилище в облаке Telegram: адрес сервера переживает перезапуск, сбой облака не затирает данные,
// старый формат блобов читается, прерванная запись не портит прежнюю версию.
const {JSDOM}=require('jsdom');const fs=require('fs');const path=require('path');const assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8').replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>','');
const page=html.replace(/<script>\n\{([\s\S]*)\}\n<\/script>/,(m,b)=>'<script>'+b+'</script>');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Облако Telegram: общее между «запусками»; можно заставить падать чтение или обрывать запись.
function cloud(){
  const db={};const c={db,failGet:false,setsLeft:Infinity,maxBytes:Infinity};
  c.api={
    getItem:(k,cb)=>setTimeout(()=>c.failGet?cb('NETWORK'):cb(null,db[k]||''),1),
    getItems:(ks,cb)=>setTimeout(()=>c.failGet?cb('NETWORK'):cb(null,Object.fromEntries(ks.map(k=>[k,db[k]||'']))),1),
    setItem:(k,v,cb)=>setTimeout(()=>{if(c.setsLeft--<=0)return;if(Buffer.byteLength(v)>c.maxBytes)return cb&&cb('VALUE_TOO_LONG');db[k]=v;cb&&cb(null,true)},1),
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
  // 6) Облако считает лимит в байтах (4096): кириллица в настройках сохраняется и читается
  const c3=cloud();c3.maxBytes=4096;w=boot(c3);await sleep(200);
  w.eval("state.profile={goal:'Ж'.repeat(9000)};saveCore(0)");await sleep(400);
  w=boot(c3,'agent');await sleep(300);
  assert.strictEqual(w.eval('state.profile.goal.length'),9000,'длинная кириллица пережила перезапуск');

  // 7) Указатель core ведёт на неполную версию, но прежняя целая осталась — восстанавливаем её
  const c4=cloud();const good=JSON.stringify({v:2,settings:{rest:90,days:6,api:'https://saved.dev',goals:{kcal:2000,p:150,f:140,c:20}},program:[{id:'a',name:'A',items:[]}],custom:[],anchor:null,foods:[]});
  c4.db.core_0=good.slice(0,40);c4.db.core_1=good.slice(40);c4.db.core='zzzzzzzz.3';c4.db.core_zzzzzzzz_0='{"broken';
  c4.db.h202611='1';c4.db.h202611_0='[{"id":"h1","day":"a","name":"A","start":'+Date.UTC(2026,10,20)+',"end":'+Date.UTC(2026,10,20,1)+',"ex":[]}]';
  w=boot(c4);await sleep(300);
  assert.strictEqual(w.document.querySelector('#apiurl').value,'https://saved.dev','восстановлена прежняя версия');
  assert.ok(!w.document.querySelector('[data-act=corereset]'));

  // 8) Целой версии нет — баннер, «чистые настройки», тренировки на месте
  const c5=cloud();c5.db.core='2';c5.db.core_0='{"v":2,"progr';
  c5.db.h202611=c4.db.h202611;c5.db.h202611_0=c4.db.h202611_0;
  w=boot(c5,'history');await sleep(300);
  assert.ok(w.document.querySelector('[data-act=corereset]'),'есть кнопка сброса');
  assert.strictEqual(w.eval('history.length'),1,'тренировки загрузились');
  w.document.querySelector('[data-act=corereset]').click();await sleep(30);w.document.querySelector('[data-act=askok]').click();await sleep(300);
  w=boot(c5,'history');await sleep(300);
  assert.ok(!w.document.querySelector('[data-act=corereset]'),'после сброса всё читается');
  assert.strictEqual(w.eval('history.length'),1);

  // 9) Переписка тренера повреждена: прежняя целая версия восстанавливается; если её нет — чат не перезаписывается
  const c6=cloud();c6.db.core=c4.db.core;Object.keys(c4.db).filter(k=>k.startsWith('core_')).forEach(k=>c6.db[k]=c4.db[k]);
  const oldChat=JSON.stringify([{r:'u',t:'старый вопрос',ts:1},{r:'a',t:'старый ответ',ts:2}]);
  c6.db.chat='bad.2';c6.db.chat_bad_0='[{"r":"u"';c6.db.chat_ok_0=oldChat;
  w=boot(c6,'agent');await sleep(300);
  assert.strictEqual(w.eval('chat.length'),2,'чат восстановлен из прежней версии');
  const c7=cloud();c7.db.core=c4.db.core;Object.keys(c4.db).filter(k=>k.startsWith('core_')).forEach(k=>c7.db[k]=c4.db[k]);
  c7.db.chat='bad.2';c7.db.chat_bad_0='[{"r":"u"';
  w=boot(c7,'agent');await sleep(300);
  assert.ok(w.eval('chatBad'),'чат помечен как не загруженный');
  assert.ok(w.document.body.textContent.includes('Переписка не загрузилась'));
  w.eval("chat.push({r:'u',t:'новое',ts:3});saveChat();flush()");await sleep(100);
  assert.strictEqual(c7.db.chat,'bad.2','старая переписка не затёрта');
  console.log('storage tests: OK');process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
