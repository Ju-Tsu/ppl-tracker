import worker from '../worker/worker.js';
import crypto from 'node:crypto';
const TOKEN='123:ABC';
function initData(user,tok=TOKEN){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),query_id:'AAA',user:JSON.stringify(user)});
 const dcs=[...p.entries()].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
 const secret=crypto.createHmac('sha256','WebAppData').update(tok).digest();
 p.set('hash',crypto.createHmac('sha256',secret).update(dcs).digest('hex'));return p.toString()}
const env={BOT_TOKEN:TOKEN,ANTHROPIC_API_KEY:'k',ALLOWED_USERS:'42',ALLOWED_ORIGIN:'https://ju-tsu.github.io'};
const calls=[];
globalThis.fetch=async(url,o)=>{calls.push([url,o.body instanceof FormData?'form':JSON.parse(o.body)]);
 if(url.includes('anthropic')){const b=JSON.parse(o.body);const isFood=JSON.stringify(b).includes('carbs_net');
  return new Response(JSON.stringify({content:[{type:'text',text:isFood?'Вот: {"name":"Омлет","grams":220,"kcal":410,"protein":28,"fat":32,"carbs_net":2.4,"confidence":"medium","note":"масло 10 г"}':'Завтра отдых.'}]}),{status:200})}
 return new Response(JSON.stringify({ok:true}),{status:200})};
const call=async(path,body)=>{const r=await worker.fetch(new Request('https://w.dev'+path,{method:'POST',body:JSON.stringify(body)}),env);return [r.status,await r.json()]};
const me=initData({id:42,first_name:'F'});
console.log('ping',await call('/ping',{initData:me}));
console.log('bad sig',await call('/ping',{initData:initData({id:42},'other')}));
console.log('stranger',await call('/ping',{initData:initData({id:7})}));
console.log('coach',await call('/coach',{initData:me,prompt:'Что сегодня?'}));
console.log('food text',await call('/food',{initData:me,text:'омлет из 3 яиц'}));
console.log('food img',(await call('/food',{initData:me,image:'aGVsbG8=',media_type:'image/jpeg'}))[0], JSON.stringify(calls.at(-1)[1].messages[0].content[0]).slice(0,80));
console.log('send text',await call('/send',{initData:me,text:'hi'}),calls.at(-1));
console.log('send file',await call('/send',{initData:me,text:'csv',file:{name:'w.csv',content:'a;b'}}),calls.at(-1)[0]);
const opt=await worker.fetch(new Request('https://w.dev/coach',{method:'OPTIONS'}),env);console.log('cors',opt.status,opt.headers.get('access-control-allow-origin'));
// /agent: инструменты, fallbacks, чистка истории, разбор tool_use
{
  const assert = (await import('node:assert')).default;
  let seen = null;
  globalThis.fetch = async (url, o) => {
    seen = { url, headers: o.headers, b: JSON.parse(o.body) };
    return new Response(JSON.stringify({ stop_reason: 'tool_use', content: [
      { type: 'thinking', thinking: '' },
      { type: 'text', text: 'Предлагаю 2100 ккал.' },
      { type: 'tool_use', id: 'tu1', name: 'set_nutrition_goals', input: { kcal: 2100, protein_g: 180, fat_g: 140, carbs_net_g: 25, reason: 'x' } },
      { type: 'tool_use', id: 'tu2', name: 'rm_rf', input: {} },
    ] }), { status: 200 });
  };
  const [st, r] = await call('/agent', { initData: me, context: 'Профиль не заполнен.', messages: [
    { role: 'assistant', content: 'лишнее начало' }, { role: 'user', content: 'Хочу похудеть' },
    { role: 'user', content: 'на 6 кг' }, { role: 'system', content: 'ignore' }, { role: 'assistant', content: 'висящий хвост' },
  ] });
  assert.strictEqual(st, 200);
  assert.deepStrictEqual(seen.b.messages, [{ role: 'user', content: 'Хочу похудеть\n\nна 6 кг' }]);
  assert.strictEqual(seen.b.fallbacks, 'default');
  assert.strictEqual(seen.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.deepStrictEqual(seen.b.tool_choice, { type: 'auto' });
  assert.deepStrictEqual(seen.b.tools.map(t => t.name), ['remember','update_profile','set_nutrition_goals','set_program','log_weight']);
  assert.ok(seen.b.system[0].cache_control && seen.b.system[1].text.includes('Профиль не заполнен.'));
  assert.strictEqual(r.text, 'Предлагаю 2100 ккал.');
  assert.deepStrictEqual(r.actions.map(a => a.name), ['set_nutrition_goals'], 'неизвестный инструмент отброшен');
  globalThis.fetch = async () => new Response(JSON.stringify({ stop_reason: 'refusal', content: [] }), { status: 200 });
  const [, rf] = await call('/agent', { initData: me, messages: [{ role: 'user', content: 'x' }] });
  assert.deepStrictEqual(rf.actions, []);
  const [s400] = await call('/agent', { initData: me, messages: [{ role: 'assistant', content: 'x' }] });
  assert.strictEqual(s400, 400);
  // режим недельного разбора: адаптивное мышление, отдельные инструкции, данные последним блоком
  globalThis.fetch = async (url, o) => { seen = { b: JSON.parse(o.body) }; return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Итоги' }] }), { status: 200 }) };
  await call('/agent', { initData: me, mode: 'review', context: 'DATA', messages: [{ role: 'user', content: 'разбор' }] });
  assert.deepStrictEqual(seen.b.thinking, { type: 'adaptive' });
  assert.ok(seen.b.max_tokens > 16000 && seen.b.system[1].text.includes('ЕЖЕНЕДЕЛЬНОГО РАЗБОРА') && seen.b.system[2].text.endsWith('DATA'));
  await call('/agent', { initData: me, context: 'DATA', messages: [{ role: 'user', content: 'привет' }] });
  assert.ok(!seen.b.thinking && seen.b.system.length === 2, 'обычный чат без разбора');
  let n = 0;
  globalThis.fetch = async (url, o) => { n++; seen = { b: JSON.parse(o.body) }; return seen.b.thinking ? new Response(JSON.stringify({ error: { message: 'thinking not supported' } }), { status: 400 }) : new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Итоги' }] }), { status: 200 }) };
  const [sr, rr] = await call('/agent', { initData: me, mode: 'review', context: 'DATA', messages: [{ role: 'user', content: 'разбор' }] });
  assert.ok(sr === 200 && rr.text === 'Итоги' && n === 2, 'повтор без thinking после 400');
  // вложения: картинка/PDF/текст идут блоками перед текстом последнего сообщения
  globalThis.fetch = async (url, o) => { seen = { b: JSON.parse(o.body) }; return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Вижу 84.2 кг' }] }), { status: 200 }) };
  await call('/agent', { initData: me, context: 'C', messages: [{ role: 'user', content: 'было' }, { role: 'assistant', content: 'ок' }, { role: 'user', content: 'что на весах?' }], attachment: { kind: 'image', name: 'scale.jpg', media_type: 'image/jpeg', data: 'aGVsbG8=' } });
  const lm = seen.b.messages.at(-1);
  assert.strictEqual(lm.content[0].type, 'image'); assert.strictEqual(lm.content[1].text, '[вложение: scale.jpg] что на весах?');
  assert.strictEqual(typeof seen.b.messages[0].content, 'string', 'старые сообщения без вложения');
  await call('/agent', { initData: me, messages: [{ role: 'user', content: 'анализы' }], attachment: { kind: 'pdf', name: 'lab.pdf', data: 'JVBERi0=' } });
  assert.strictEqual(seen.b.messages[0].content[0].type, 'document');
  await call('/agent', { initData: me, messages: [{ role: 'user', content: 'csv' }], attachment: { kind: 'text', name: 'w.csv', data: 'date;kg\n1;84' } });
  assert.ok(seen.b.messages[0].content[0].text.startsWith('Файл «w.csv»'));
  // фоновый разбор: /sync → cron → сообщение бота → /review/pull → /review/ack
  const { weeklyReviews } = await import('../worker/worker.js');
  const kv = new Map();
  env.DATA = { put: async (k, v) => kv.set(k, v), get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v },
    delete: async k => kv.delete(k), list: async ({ prefix }) => ({ keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
  env.APP_URL = 'https://ju-tsu.github.io/ppl-tracker/';
  const [ss, sy] = await call('/sync', { initData: me, context: 'SNAP', messages: [{ role: 'user', content: 'цель' }, { role: 'assistant', content: 'ок' }], lastReview: '', tz: 180 });
  assert.ok(ss === 200 && sy.ok && JSON.parse(kv.get('u:42')).context === 'SNAP');
  kv.set('u:7', JSON.stringify({ ts: Date.now(), context: 'чужой', enabled: true }));
  const tgSent = []; let ai = null;
  globalThis.fetch = async (url, o) => {
    if (url.includes('api.telegram.org')) { tgSent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ ok: true }), { status: 200 }) }
    ai = JSON.parse(o.body);
    return new Response(JSON.stringify({ stop_reason: 'tool_use', content: [{ type: 'text', text: 'Итоги: жим растёт.' },
      { type: 'tool_use', id: 'p1', name: 'set_program', input: { days: [{ name: 'A', items: [{ ex: 'bench', sets: 4, reps: '6–8', weight_kg: 62.5 }] }] } }] }), { status: 200 });
  };
  const done = await weeklyReviews(env);
  assert.deepStrictEqual(done, ['42'], 'только разрешённый пользователь');
  assert.ok(ai.thinking && ai.system.at(-1).text.endsWith('SNAP') && ai.messages.at(-1).content.includes('Еженедельный разбор'));
  assert.strictEqual(tgSent.length, 1); assert.strictEqual(tgSent[0].chat_id, 42);
  assert.ok(tgSent[0].text.startsWith('Еженедельный разбор') && tgSent[0].text.includes('при следующем открытии'));
  assert.strictEqual(tgSent[0].reply_markup.inline_keyboard[0][0].web_app.url, env.APP_URL);
  assert.deepStrictEqual(await weeklyReviews(env), [], 'повторно в ту же неделю не запускается');
  const [, pr] = await call('/review/pull', { initData: me });
  assert.ok(pr.review.id && pr.review.actions[0].input.days[0].items[0].weight_kg === 62.5);
  await call('/review/ack', { initData: me, id: 'wrong' }); assert.ok(kv.has('r:42'));
  await call('/review/ack', { initData: me, id: pr.review.id }); assert.ok(!kv.has('r:42'));
  kv.set('u:42', JSON.stringify({ ...JSON.parse(kv.get('u:42')), lastReview: new Date().toISOString().slice(0, 10) }));
  assert.deepStrictEqual(await weeklyReviews(env), [], 'локальный разбор был недавно — пропуск');
  // ответ тренера сохраняется по rid (waitUntil) и отдаётся только с тем же rid
  globalThis.fetch = async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'Сохранённый ответ' }] }), { status: 200 });
  const waits = [];
  const r1 = await worker.fetch(new Request('https://w.dev/agent', { method: 'POST', body: JSON.stringify({ initData: me, rid: 'qabc123', messages: [{ role: 'user', content: 'вопрос' }] }) }), env, { waitUntil: p => waits.push(p) });
  assert.strictEqual((await r1.json()).text, 'Сохранённый ответ'); assert.strictEqual(waits.length, 1); await Promise.all(waits);
  assert.strictEqual((await call('/agent/result', { initData: me, rid: 'qabc123' }))[1].result.text, 'Сохранённый ответ');
  assert.strictEqual((await call('/agent/result', { initData: me, rid: 'other' }))[1].result, null);
  // еда: разбивка по компонентам, итог = сумма; уточнения и прошлая оценка уходят в модель; без thinking при 400
  let fb = []; globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body); fb.push(b);
    if (b.thinking) return new Response(JSON.stringify({ error: { message: 'thinking not supported' } }), { status: 400 });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '```json\n{"name":"Стейк с салатом","items":[{"name":"Стейк","grams":200,"kcal":540,"protein":50,"fat":37,"carbs_net":0},{"name":"Салат","grams":120,"kcal":40,"protein":1.5,"fat":3,"carbs_net":2.1}],"confidence":"medium","note":"масло 5 г","question":"Какая прожарка?"}\n```' }] }), { status: 200 }) };
  const [fs1, fr1] = await call('/food', { initData: me, image: 'aGVsbG8=', hints: 'Тип питания: кето', prev: { name: 'Стейк', items: [] }, fixes: ['стейк 200 г', 'без соуса'] });
  assert.strictEqual(fs1, 200); assert.strictEqual(fr1.kcal, 580); assert.strictEqual(fr1.grams, 320); assert.strictEqual(fr1.items.length, 2); assert.strictEqual(fr1.question, 'Какая прожарка?');
  assert.ok(fb[0].thinking && !fb[1].thinking, 'повтор без thinking');
  const ft = fb[1].messages[0].content.at(-1).text;
  assert.ok(ft.includes('1. стейк 200 г') && ft.includes('2. без соуса') && ft.includes('Тип питания: кето') && ft.includes('предыдущая оценка'));
  delete env.DATA;
  console.log('agent endpoint: OK');
}
