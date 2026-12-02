// ИИ-тренер во вкладке «Тренер»: jsdom + подменённый сервер /agent.
const {JSDOM}=require('jsdom');const fs=require('fs');const path=require('path');const assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8').replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>','');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Снимаем обёртку { … } вокруг скрипта, чтобы тест видел state/EX через window.eval.
const page=html.replace(/<script>\n\{([\s\S]*)\}\n<\/script>/,(m,b)=>'<script>'+b+'</script>');
function boot(ls={},cloud){
  const sent=[];let reply=null;
  const dom=new JSDOM(page,{runScripts:'dangerously',pretendToBeVisual:true,url:'https://x.test/#agent',beforeParse(w){
    w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};
    Object.entries(ls).forEach(([k,v])=>w.localStorage.setItem(k,v));
    if(cloud)w.Telegram={WebApp:{initData:'x',initDataUnsafe:{},isVersionAtLeast:()=>true,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},setBottomBarColor(){},disableVerticalSwipes(){},
      HapticFeedback:{impactOccurred(){},notificationOccurred(){},selectionChanged(){}},BackButton:{show(){},hide(){},onClick(){},offClick(){}},
      CloudStorage:{getItem:(k,cb)=>cb(null,cloud[k]||''),getItems:(ks,cb)=>cb(null,Object.fromEntries(ks.map(k=>[k,cloud[k]||'']))),setItem:(k,v,cb)=>{cloud[k]=v;cb&&cb(null,true)},getKeys:cb=>cb(null,Object.keys(cloud)),removeItems:(ks,cb)=>{ks.forEach(k=>delete cloud[k]);cb&&cb(null,true)}}}};
    w.Response=globalThis.Response;
    w.fetch=async(url,o)=>{const b=JSON.parse(o.body);sent.push({url,b});const r=reply(b);return new Response(JSON.stringify(r),{status:200,headers:{'content-type':'application/json'}})};
  }});
  const w=dom.window;
  return {w,d:w.document,sent,setReply:f=>reply=f};
}
const click=(d,s)=>{const e=typeof s==='string'?d.querySelector(s):s;if(!e)throw new Error('no '+s);e.click()};

(async()=>{
  let {w,d,sent,setReply}=boot();
  await sleep(300);
  assert.ok(d.querySelector('#nav a[data-v=agent]'),'вкладка Тренер есть');
  assert.ok(d.querySelector('.ph h1').textContent.includes('ИИ-тренер'));
  w.eval("state.settings.api='https://w.test'");

  // 0) Телефон: Enter в поле чата не отправляет; при вводе прячется нижняя панель
  const aq=d.querySelector('#aq');aq.value='строка';aq.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await sleep(20);
  assert.strictEqual(sent.length,0,'Enter не отправляет');aq.value='';
  aq.dispatchEvent(new w.FocusEvent('focusin',{bubbles:true}));assert.ok(d.body.classList.contains('kb'),'панель спрятана при вводе');
  aq.dispatchEvent(new w.FocusEvent('focusout',{bubbles:true}));await sleep(200);assert.ok(!d.body.classList.contains('kb'));
  // 1) Цель → профиль и вес применяются сразу, питание ждёт подтверждения
  setReply(()=>({text:'Принял. Предлагаю питание под дефицит.',actions:[
    {id:'t1',name:'update_profile',input:{goal:'−6 кг к марту',goal_type:'fat_loss',sex:'m',age:34,height_cm:182,weight_kg:90,diet:'строгое кето'}},
    {id:'t2',name:'set_nutrition_goals',input:{kcal:2100,protein_g:180,fat_g:140,carbs_net_g:25,reason:'Миффлин × 1.5 − 500'}}]}));
  const t=d.querySelector('#aq');t.value='Хочу похудеть на 6 кг к марту';click(d,'[data-act=asend]');
  await sleep(100);
  const req=sent.at(-1);
  assert.strictEqual(req.url,'https://w.test/agent');
  assert.deepStrictEqual(req.b.messages,[{role:'user',content:'Хочу похудеть на 6 кг к марту'}]);
  assert.ok(req.b.context.includes('Профиль не заполнен')&&req.b.context.includes('bench: Жим штанги лёжа'),'контекст с библиотекой');
  assert.strictEqual(w.eval('state.profile.goal'),'−6 кг к марту');
  assert.strictEqual(w.eval('Object.values(state.weights)[0]'),90,'вес из профиля записан');
  assert.strictEqual(w.eval('state.settings.goals.kcal'),2200,'питание не применено без подтверждения');
  console.log('cards:',[...d.querySelectorAll('.act')].map(e=>e.querySelector('b').textContent).join(' | '));
  click(d,'[data-act=aok]');await sleep(20);
  assert.deepStrictEqual(JSON.parse(w.eval('JSON.stringify(state.settings.goals)')),{kcal:2100,p:180,f:140,c:25});
  console.log('header:',d.querySelector('.ph .sub').textContent,'| weight:',d.querySelector('.agw b').textContent);

  // 2) Программа: новое упражнение + неизвестный id отбрасывается; отмена возвращает прежнюю
  const before=w.eval('JSON.stringify(state.program)');
  setReply(b=>{assert.ok(b.messages.at(-2).content.includes('[применено: питание: 2100 ккал'),'модель видит, что применено');
    return {text:'Новая программа на 4 дня.',actions:[{id:'t3',name:'set_program',input:{sessions_before_rest:4,reason:'4 тренировки в неделю',
      new_exercises:[{id:'a_hackSquat',name:'Гакк-приседания',category:'legs',primary:['quads'],secondary:['glutes','nope']}],
      days:[{name:'Верх A',items:[{ex:'bench',sets:4,reps:'6–8'},{ex:'row',sets:4,reps:'8–10'},{ex:'zzz',sets:3,reps:'10'}]},
            {name:'Низ A',items:[{ex:'a_hackSquat',sets:3,reps:'8–12'},{ex:'rdl',sets:3,reps:'8–10'}]}]}}]}});
  d.querySelector('#aq').value='Могу ходить 4 раза в неделю';click(d,'[data-act=asend]');await sleep(100);
  const btns=d.querySelectorAll('[data-act=aok]');click(d,btns[btns.length-1]);await sleep(20);
  const P=JSON.parse(w.eval('JSON.stringify(state.program)'));
  assert.deepStrictEqual(P.map(x=>x.name),['Верх A','Низ A']);
  assert.deepStrictEqual(P[0].items.map(x=>x.ex),['bench','row'],'неизвестный id отброшен');
  assert.strictEqual(P[1].items[0].ex,'a_hacksquat');
  assert.strictEqual(w.eval("EX.a_hacksquat.n"),'Гакк-приседания');
  assert.deepStrictEqual(JSON.parse(w.eval("JSON.stringify(EX.a_hacksquat.s)")),['glutes']);
  assert.strictEqual(w.eval('state.settings.days'),4);
  const undo=[...d.querySelectorAll('[data-act=aundo]')].pop();click(d,undo);await sleep(20);
  assert.strictEqual(w.eval('JSON.stringify(state.program)'),before,'отмена вернула программу');
  assert.strictEqual(w.eval('state.settings.days'),6);

  // 3) Ручная запись веса и плохие значения от модели
  d.querySelector('#wkg').value='89,4';click(d,'[data-act=wlog]');await sleep(20);
  assert.strictEqual(d.querySelector('.agw b').textContent,'89.4 кг');
  setReply(()=>({text:'',actions:[{id:'t4',name:'set_nutrition_goals',input:{kcal:300,protein_g:100,fat_g:10,carbs_net_g:10,reason:'x'}}]}));
  d.querySelector('#aq').value='урежь калории';click(d,'[data-act=asend]');await sleep(100);
  const ok=[...d.querySelectorAll('[data-act=aok]')].pop();click(d,ok);await sleep(20);
  assert.strictEqual(w.eval('state.settings.goals.kcal'),2100,'слишком низкие калории не применились');
  // 4) ошибка сервера не ломает чат и не уходит модели
  setReply(()=>{throw new Error('boom')});
  w.fetch=async()=>new Response(JSON.stringify({error:'Anthropic: overloaded'}),{status:500});
  d.querySelector('#aq').value='ещё вопрос';click(d,'[data-act=asend]');await sleep(100);
  assert.ok([...d.querySelectorAll('.msg.a')].pop().textContent.includes('overloaded'));
  console.log('messages in chat:',d.querySelectorAll('.msg').length);

  // 5) чат и профиль переживают перезагрузку
  await sleep(1200);
  const ls={};Object.keys(w.localStorage).filter(k=>k.startsWith('ppl:')).forEach(k=>ls[k]=w.localStorage.getItem(k));
  ({w,d,sent,setReply}=boot(ls));await sleep(300);
  assert.strictEqual(d.querySelectorAll('.msg').length,8);
  assert.strictEqual(w.eval('state.profile.diet'),'строгое кето');
  assert.ok(w.eval("agentCtx()").includes("строгое кето"),"тренер видит питание из профиля");
  // 6) Еда: время обязательно, запись можно поправить; в контексте тренера — время приёма
  w.location.hash='food';await sleep(50);
  click(d,'[data-act=fday][data-n="-1"]');await sleep(20);
  click(d,'[data-act=fman]');await sleep(20);
  assert.strictEqual(d.querySelector('#etm').value,'','за прошлый день время не подставляется');
  d.querySelector('#en').value='Омлет';d.querySelector('#ek').value='450';d.querySelector('#ep').value='30';
  click(d,'[data-act=fsave]');await sleep(20);
  assert.ok(!d.querySelector('#sheet').hidden,'без времени не сохраняется');
  d.querySelector('#etm').value='08:30';click(d,'[data-act=fsave]');await sleep(20);
  click(d,'[data-act=fman]');await sleep(20);d.querySelector('#etm').value='07:15';d.querySelector('#en').value='Кофе';d.querySelector('#ek').value='20';click(d,'[data-act=fsave]');await sleep(20);
  assert.deepStrictEqual([...d.querySelectorAll('.ftm')].map(e=>e.textContent),['07:15','08:30'],'отсортировано по времени');
  click(d,d.querySelectorAll('.ftm')[1]);await sleep(20);d.querySelector('#etm').value='09:00';click(d,'[data-act=fsave]');await sleep(20);
  assert.deepStrictEqual([...d.querySelectorAll('.ftm')].map(e=>e.textContent),['07:15','09:00'],'время поправлено');
  assert.ok(w.eval('deepCtx()').includes('09:00 Омлет 450/Б30'));
  // 7) Недельный разбор: запрос в режиме review, программа с весами применяется сама, есть откат
  w.eval("history.unshift({id:'h1',day:state.program[0].id,name:'X',start:Date.now()-864e5,end:Date.now()-864e5+36e5,ex:[{ex:'bench',sets:[{w:60,r:8},{w:60,r:8}]}]})");
  assert.strictEqual(w.eval('reviewDue()'),true);
  setReply(b=>{assert.strictEqual(b.mode,'review');assert.ok(b.context.includes('Прогресс по упражнениям программы')&&/- c_chestpress \([^)]*\): план 5×6–10/.test(b.context));
    return {text:'Итоги недели: жим 60×8 во всех подходах.',actions:[{id:'r1',name:'set_program',input:{reason:'прогрессия',days:[{name:'Верх A',items:[{ex:'bench',sets:4,reps:'6–8',weight_kg:62.5,note:'RIR 1–2'},{ex:'row',sets:4,reps:'8–10'}]}]}}]}});
  w.location.hash='program';await sleep(20);
  w.eval('maybeReview()');await sleep(150);
  assert.strictEqual(w.eval('state.program[0].items[0].w'),62.5,'вес применён автоматически');
  assert.strictEqual(w.eval('state.review.last'),w.eval('dkey(Date.now())'));
  assert.strictEqual(w.eval('reviewDue()'),false,'следующий разбор через неделю');
  assert.ok(d.querySelector('#nav a[data-v=agent]').classList.contains('live'),'точка на вкладке тренера');
  w.eval('startDay(0)');w.location.hash='workout';await sleep(30);
  assert.ok(d.querySelector('.exc .mut').textContent.includes('цель 62.5 кг × 6–8 · RIR 1–2'));
  assert.strictEqual(d.querySelector('.exc input[data-f=w]').placeholder,'60','прошлый вес в подсказке');
  w.eval('draft=null');w.location.hash='agent';await sleep(30);
  assert.ok(!d.querySelector('#nav a[data-v=agent]').classList.contains('live'));
  const card=[...d.querySelectorAll('.act')].pop();assert.ok(card.textContent.includes('Применено автоматически'));
  click(d,[...d.querySelectorAll('[data-act=aundo]')].pop());await sleep(20);
  assert.strictEqual(w.eval('state.program[0].items[0].w'),undefined,'откат');
  // 8) Фоновый разбор с сервера: снимок уходит после изменений, готовый разбор применяется при открытии
  ({w,d,sent,setReply}=boot({},{}));await sleep(300);
  w.eval("state.settings.api='https://w.test';state.profile={goal:'сила'};state.welcomed=1");
  const calls=[];
  w.fetch=async(url,o)=>{const b=JSON.parse(o.body);calls.push({url,b});
    if(url.endsWith('/review/pull'))return new Response(JSON.stringify({review:{id:'srv1',ts:Date.now(),date:'2026-12-07',text:'Итоги: всё по плану.',actions:[{id:'q1',name:'set_nutrition_goals',input:{kcal:2300,protein_g:190,fat_g:160,carbs_net_g:25,reason:'тренд'}}]}}),{status:200});
    return new Response(JSON.stringify({ok:true}),{status:200})};
  w.eval('syncSoon();flush()');await sleep(50);
  const sy=calls.find(c=>c.url.endsWith('/sync'));assert.ok(sy&&sy.b.context.includes('Прогресс по упражнениям')&&sy.b.tz!==undefined,'снимок отправлен');
  await w.eval('pullReview()');await sleep(50);
  assert.strictEqual(w.eval('state.settings.goals.kcal'),2300,'питание из фонового разбора применено');
  assert.strictEqual(w.eval('state.review.last'),'2026-12-07');
  assert.ok(calls.some(c=>c.url.endsWith('/review/ack')&&c.b.id==='srv1'),'подтверждено');
  await w.eval('pullReview()');await sleep(50);
  assert.strictEqual(w.eval('chat.filter(m=>m.review).length'),1,'тот же разбор второй раз не добавляется');
  // 9) Вложение: текстовый файл уходит с сообщением, в чате — только пометка; состав тела со скрина весов
  let last=null;w.fetch=async(url,o)=>{last=JSON.parse(o.body);return new Response(JSON.stringify({text:'Вес 84.2 кг, жир 17.5%.',actions:[{id:'s1',name:'log_weight',input:{kg:84.2,date:'2026-11-29',body_fat_pct:17.5,muscle_kg:38.4,water_pct:999}}]}),{status:200})};
  w.location.hash='agent';await sleep(30);
  await w.eval(`pickAtt(new File(['date;kg\\n1;84'],'scale.csv',{type:'text/csv'}))`);await sleep(30);
  assert.ok(d.querySelector('.att').textContent.includes('scale.csv'),'превью вложения');
  click(d,'[data-act=asend]');await sleep(100);
  assert.strictEqual(last.attachment.kind,'text');assert.strictEqual(last.messages.at(-1).content,'[вложение: scale.csv] Посмотри вложение');
  assert.ok(!d.querySelector('.att'),'вложение отправлено и убрано');
  assert.ok(d.querySelector('.msg.u .matt').textContent.includes('scale.csv'));
  assert.ok(!w.eval('JSON.stringify(chat)').includes('date;kg'),'содержимое файла не хранится в чате');
  assert.deepStrictEqual(JSON.parse(w.eval("JSON.stringify(state.comp['2026-11-29'])")),{body_fat_pct:17.5,muscle_kg:38.4},'неправдоподобная вода отброшена');
  assert.ok(w.eval('agentCtx()').includes('Состав тела (умные весы): 11-29 жир 17.5%, мышцы 38.4 кг'));
  // 10) При открытии чата — прокрутка к последнему сообщению
  const scrolls=[];w.scrollTo=(x,y)=>scrolls.push(y);
  w.location.hash='food';await sleep(30);scrolls.length=0;w.location.hash='agent';await sleep(200);
  assert.ok(scrolls.length&&scrolls.every(y=>y===w.document.documentElement.scrollHeight||y===w.document.body.scrollHeight),'прокрутка вниз при входе');

  // 11) Еда по фото: состав редактируется, итог пересчитывается; уточнение уходит в ИИ вместе с прошлой оценкой
  const fq=[];w.fetch=async(url,o)=>{const b=JSON.parse(o.body);fq.push({url,b});
    const items=b.fixes&&b.fixes.length?[{name:'Курица гриль',grams:200,kcal:330,protein:62,fat:7.2,carbs_net:0},{name:'Брокколи',grams:100,kcal:34,protein:2.8,fat:0.4,carbs_net:4}]
      :[{name:'Курица гриль',grams:150,kcal:248,protein:46.5,fat:5.4,carbs_net:0},{name:'Брокколи',grams:100,kcal:34,protein:2.8,fat:0.4,carbs_net:4},{name:'Масло',grams:10,kcal:88,protein:0,fat:10,carbs_net:0}];
    const sum=k=>items.reduce((a,x)=>a+x[k],0);
    return new Response(JSON.stringify({name:'Курица с брокколи',grams:sum('grams'),kcal:sum('kcal'),protein:sum('protein'),fat:sum('fat'),carbs_net:sum('carbs_net'),items,confidence:'medium',note:'масло 10 г',question:'Жарили на масле?'}),{status:200})};
  w.location.hash='food';await sleep(30);
  w.eval("state.profile.diet='строгое кето'");w.eval("state.foods.push({id:'fmy',n:'Мой сыр',kcal:350,p:25,f:27,c:1})");
  w.eval("analyze({image:'aGVsbG8=',media_type:'image/jpeg'})");await sleep(80);
assert.ok(fq[0].b.hints.includes('Мой сыр 350/25/27/1')&&fq[0].b.hints.includes('строгое кето'),'в распознавание уходят свои продукты и тип питания');
  assert.strictEqual(d.querySelectorAll('.fir').length,3,'состав из 3 компонентов');
  assert.ok(d.querySelector('.fq').textContent.includes('Жарили на масле?'),'вопрос ИИ показан');
  assert.strictEqual(d.querySelector('#ek').value,'370');
  const g0=d.querySelector('[data-it=g][data-k="0"]');g0.value='300';g0.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.strictEqual(d.querySelector('#ek').value,String(Math.round(248*2+34+88)),'курица ×2 — итог пересчитан');
  assert.strictEqual(d.querySelector('#eg').value,'410');
  click(d,'[data-act=fitrm][data-k="2"]');assert.strictEqual(d.querySelector('#ek').value,String(Math.round(248*2+34)),'масло убрано');
  const eg=d.querySelector('#eg');eg.value='200';eg.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.strictEqual(d.querySelector('[data-it=g][data-k="0"]').value,'150','общая масса масштабирует компоненты');
  d.querySelector('#ffix').value='масла не было, курицы 200 г';click(d,'[data-act=ffix]');await sleep(80);
  const fr=fq.at(-1).b;assert.deepStrictEqual(fr.fixes,['масла не было, курицы 200 г']);assert.ok(fr.image,'фото уходит повторно');
  assert.strictEqual(fr.prev.items.length,2,'ИИ видит текущий (ручной) состав');
  d.querySelector('#ffix').value='брокколи 100 г';click(d,'[data-act=ffix]');await sleep(80);
  assert.strictEqual(fq.at(-1).b.fixes.length,2,'уточнения копятся');
  assert.strictEqual(d.querySelector('#ek').value,'364');
  d.querySelector('#etm').value='13:30';click(d,'[data-act=fsave]');await sleep(30);
  const saved=w.eval("JSON.stringify((meals[foodDay]||[]).find(e=>e.n==='Курица с брокколи'))");
  assert.ok(JSON.parse(saved).items.length===2,'состав сохранён в записи');
  click(d,[...d.querySelectorAll('.ftm')].find(b=>b.textContent==='13:30'));await sleep(20);
  assert.strictEqual(d.querySelectorAll('.fir').length,2,'при правке записи состав снова редактируется');
  w.eval('closeSheet()');
  // справочник: поиск по нескольким словам
  click(d,'[data-act=fprod]');const q=d.querySelector('#fq');q.value='куриная грудка';q.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.ok(d.querySelectorAll('#flist .pi').length>=2&&d.querySelector('#flist').textContent.includes('Справочник'));
  assert.ok(w.eval('LIB.length')>=150,'справочник большой');w.eval('closeSheet()');
  // 12) Память тренера: remember применяется сам, видна в контексте и переживает «Новый разговор»
  w.fetch=async()=>new Response(JSON.stringify({text:'Запомнил.',actions:[{id:'m1',name:'remember',input:{facts:['Не любит выпады','Колено ноет на разгибаниях']}}]}),{status:200});
  w.location.hash='agent';await sleep(30);await w.eval("agentSend('Не люблю выпады, и колено ноет на разгибаниях')");
  assert.strictEqual(w.eval('state.memory.length'),2);
  assert.ok(w.eval('agentCtx()').includes('Не любит выпады'));
  w.fetch=async()=>new Response(JSON.stringify({text:'Ок.',actions:[{id:'m2',name:'remember',input:{forget:['Колено ноет на разгибаниях']}}]}),{status:200});
  await w.eval("agentSend('Колено прошло')");assert.strictEqual(w.eval('state.memory.length'),1,'устаревший факт удалён');
  w.eval('chat=[]');w.eval('render()');assert.ok(d.querySelector('.mem').textContent.includes('Не любит выпады'),'память видна после очистки чата');
  // 13) Вопрос с главной идёт в общий чат; ответ, потерянный при закрытии, забирается с сервера
  let ag=null;w.fetch=async(url,o)=>{const b=JSON.parse(o.body);if(url.endsWith('/agent'))ag=b;return new Response(JSON.stringify({text:'Сегодня грудь.',actions:[]}),{status:200})};
  w.location.hash='program';await sleep(30);d.querySelector('#cq').value='Что сегодня?';click(d,'[data-act=askcoach]');await sleep(80);
  assert.ok(ag&&ag.rid&&ag.messages.at(-1).content==='Что сегодня?','вопрос с главной — в тот же чат');
  assert.strictEqual(d.querySelector('#cout').textContent,'Сегодня грудь.');
  assert.ok(w.eval("chat.some(m=>m.home&&m.t==='Что сегодня?')"));
  w.eval("chat.push({r:'u',t:'Вопрос перед закрытием',ts:Date.now(),rid:'qlost1',pend:1})");
  w.fetch=async(url,o)=>{const b=JSON.parse(o.body);return new Response(JSON.stringify(url.endsWith('/agent/result')&&b.rid==='qlost1'?{result:{rid:'qlost1',text:'Ответ, который не дошёл',actions:[]}}:{}),{status:200})};
  await w.eval('recoverReply()');assert.strictEqual(w.eval('chat.at(-1).t'),'Ответ, который не дошёл','ответ восстановлен');
  assert.ok(!w.eval('chat.at(-2).pend'));
  console.log('agent tests: OK');
  process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
