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
  assert.deepStrictEqual(seen.b.tools.map(t => t.name), ['update_profile', 'set_nutrition_goals', 'set_program', 'log_weight']);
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
  console.log('agent endpoint: OK');
}
