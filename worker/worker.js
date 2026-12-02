// PPL tracker — Cloudflare Worker
// Endpoints (POST, JSON, все требуют initData из Telegram):
//   /ping   — проверка связи
//   /coach  — {prompt} → {text}            быстрый ответ тренера
//   /agent  — {messages, context} → {text, actions}  ИИ-тренер: цель → программа и питание
//             actions — предложения (профиль, питание, программа, вес); применяет их приложение
//             только после подтверждения пользователя
//   /food   — {image?, text?, hints?, prev?, fixes?} → КБЖУ в JSON с разбивкой по ингредиентам
//   /agent/result — {rid} → ответ тренера, если приложение закрылось, пока он готовился
//   /send   — {text?, file?:{name,content}} → бот присылает сообщение/файл в твой чат
//   /sync   — {context, messages, lastReview, enabled} → снимок данных в KV для фонового разбора
//   /review/pull, /review/ack — забрать и подтвердить готовый фоновый разбор
// Cron (wrangler.toml [triggers]) раз в неделю: weeklyReviews → разбор + сообщение от бота.
// KV-привязка DATA, переменная APP_URL — адрес мини-аппа для кнопки в сообщении.
// Переменные окружения:
//   BOT_TOKEN (secret)          — токен бота от @BotFather
//   ANTHROPIC_API_KEY (secret)  — ключ Anthropic API
//   ALLOWED_USERS               — Telegram ID через запятую (кто может пользоваться)
//   ALLOWED_ORIGIN              — например https://ju-tsu.github.io
//   MODEL                       — необязательно, по умолчанию claude-sonnet-5-5

export default {
  async fetch(req, env, ctx) {
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Max-Age': '86400',
    };
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'content-type': 'application/json; charset=utf-8' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ error: 'Только POST' }, 405);

    let body;
    try { body = await req.json(); } catch { return json({ error: 'Некорректный JSON' }, 400); }

    const user = await verifyInitData(body.initData, env.BOT_TOKEN);
    if (!user) return json({ error: 'Открой приложение из Telegram (initData не прошёл проверку)' }, 401);
    const allowed = (env.ALLOWED_USERS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!allowed.length || !allowed.includes(String(user.id))) return json({ error: `Твой ID ${user.id} не в ALLOWED_USERS` }, 403);

    const path = new URL(req.url).pathname;
    try {
      if (path === '/ping') return json({ ok: true, user: user.id });

      if (path === '/coach') {
        const prompt = String(body.prompt || '').slice(0, 20000);
        if (!prompt) return json({ error: 'Пустой вопрос' }, 400);
        const text = await claude(env, [{ type: 'text', text: prompt }], 'Ты — опытный тренер по бодибилдингу и спортивному питанию. Отвечай по-русски, кратко и конкретно.', 800);
        return json({ text });
      }

      if (path === '/agent') {
        const messages = cleanMessages(body.messages);
        if (!messages.length) return json({ error: 'Пустой запрос' }, 400);
        const att = body.attachment;
        if (att && att.data) {
          // Вложение — к последнему сообщению атлета, перед его текстом.
          const last = messages[messages.length - 1], blocks = [];
          const data = String(att.data), name = String(att.name || 'файл').slice(0, 80);
          if (att.kind === 'image') {
            if (data.length > 7_000_000) return json({ error: 'Изображение слишком большое' }, 413);
            blocks.push({ type: 'image', source: { type: 'base64', media_type: /^image\/(jpeg|png|webp|gif)$/.test(att.media_type) ? att.media_type : 'image/jpeg', data } });
          } else if (att.kind === 'pdf') {
            if (data.length > 11_000_000) return json({ error: 'PDF слишком большой' }, 413);
            blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: name });
          } else if (att.kind === 'text') {
            blocks.push({ type: 'text', text: `Файл «${name}»:\n` + data.slice(0, 200000) });
          }
          if (blocks.length) last.content = [...blocks, { type: 'text', text: `[вложение: ${name}] ` + last.content }];
        }
        const rid = /^[\w-]{4,40}$/.test(body.rid || '') ? body.rid : '';
        // Ответ кладём в KV в waitUntil: если приложение закрыли во время ответа, оно заберёт его при открытии.
        const job = runAgent(env, messages, String(body.context || ''), body.mode === 'review').then(async r => {
          if (rid && env.DATA) await env.DATA.put('a:' + user.id, JSON.stringify({ rid, ts: Date.now(), ...r }), { expirationTtl: 3 * 86400 }).catch(() => {});
          return r;
        });
        if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(() => {}));
        return json(await job);
      }
      if (path === '/agent/result') {
        if (!env.DATA) return json({ result: null });
        const r = await env.DATA.get('a:' + user.id, 'json');
        return json({ result: r && r.rid === body.rid ? r : null });
      }

      // Снимок данных для фонового разбора (KV). Приложение шлёт его после изменений.
      if (path === '/sync') {
        if (!env.DATA) return json({ ok: false, error: 'KV не подключён' });
        const snap = { ts: Date.now(), context: String(body.context || '').slice(0, 80000),
          messages: Array.isArray(body.messages) ? body.messages.slice(-20) : [],
          lastReview: String(body.lastReview || ''), tz: Number(body.tz) || 0, enabled: body.enabled !== false };
        await env.DATA.put('u:' + user.id, JSON.stringify(snap));
        return json({ ok: true });
      }
      // Готовый фоновый разбор: приложение забирает, применяет и подтверждает.
      if (path === '/review/pull') {
        if (!env.DATA) return json({ review: null });
        const r = await env.DATA.get('r:' + user.id, 'json');
        return json({ review: r || null });
      }
      if (path === '/review/ack') {
        if (!env.DATA) return json({ ok: true });
        const r = await env.DATA.get('r:' + user.id, 'json');
        if (r && r.id === body.id) await env.DATA.delete('r:' + user.id);
        return json({ ok: true });
      }

      if (path === '/food') {
        const content = [];
        if (body.image) {
          if (body.image.length > 7_000_000) return json({ error: 'Фото слишком большое' }, 413);
          content.push({ type: 'image', source: { type: 'base64', media_type: /^image\/(jpeg|png|webp)$/.test(body.media_type) ? body.media_type : 'image/jpeg', data: body.image } });
        }
        const desc = String(body.text || '').slice(0, 2000);
        if (!content.length && !desc) return json({ error: 'Нужно фото или описание' }, 400);
        const hints = String(body.hints || '').slice(0, 6000);
        const fixes = (Array.isArray(body.fixes) ? body.fixes : []).map(f => String(f || '').trim().slice(0, 500)).filter(Boolean).slice(-6);
        const prev = body.prev ? JSON.stringify(body.prev).slice(0, 4000) : '';
        content.push({ type: 'text', text:
          (desc ? 'Описание от атлета: ' + desc + '\n' : '') +
          (hints ? 'Контекст атлета (используй, если подходит):\n' + hints + '\n' : '') +
          (prev ? 'Твоя предыдущая оценка этого блюда: ' + prev + '\n' : '') +
          (fixes.length ? 'Уточнения атлета (это факты, они важнее твоей оценки по фото; учти ВСЕ по порядку):\n' + fixes.map((f, i) => `${i + 1}. ${f}`).join('\n') + '\n' : '') +
          FOOD_TASK });
        let d;
        try { d = await claudeCall(env, { max_tokens: 12000, system: FOOD_SYSTEM, thinking: { type: 'adaptive' }, messages: [{ role: 'user', content }] }); }
        catch (e) { if (e.status !== 400) throw e; d = await claudeCall(env, { max_tokens: 3000, system: FOOD_SYSTEM, messages: [{ role: 'user', content }] }); }
        if (d.stop_reason === 'refusal') return json({ error: 'ИИ отказался оценивать это фото' }, 422);
        const r = parseFood((d.content || []).filter(b => b.type === 'text').map(b => b.text).join(''));
        if (!r) return json({ error: 'ИИ не вернул данные' }, 502);
        if (r.error) return json({ error: r.error }, 422);
        return json(r);
      }

      if (path === '/send') {
        const text = body.text ? String(body.text).slice(0, 4000) : '';
        if (body.file && body.file.content) {
          const fd = new FormData();
          fd.append('chat_id', String(user.id));
          if (text) fd.append('caption', text.slice(0, 1000));
          const name = String(body.file.name || 'export.txt').replace(/[^\w.\-]/g, '_');
          fd.append('document', new Blob([String(body.file.content)], { type: 'application/octet-stream' }), name);
          await tgApi(env, 'sendDocument', fd);
        } else if (text) {
          await tgApi(env, 'sendMessage', JSON.stringify({ chat_id: user.id, text }));
        } else return json({ error: 'Нечего отправлять' }, 400);
        return json({ ok: true });
      }
    } catch (e) {
      return json({ error: String(e.message || e) }, 500);
    }
    return json({ error: 'Не найдено' }, 404);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(weeklyReviews(env));
  },
};
export { weeklyReviews };

// ИИ-тренер: обычный чат или недельный разбор (review).
async function runAgent(env, messages, context, review) {
  const system = [{ type: 'text', text: AGENT_SYSTEM, cache_control: { type: 'ephemeral' } }];
  if (review) system.push({ type: 'text', text: REVIEW_SYSTEM });
  system.push({ type: 'text', text: 'Текущие данные атлета из трекера:\n' + String(context).slice(0, 80000) });
  const base = { system, tools: AGENT_TOOLS, tool_choice: { type: 'auto' }, messages };
  let d;
  if (review) {
    // Недельный разбор — с адаптивным мышлением: модель сама решает, сколько думать.
    // Если модель/аккаунт не принимает параметр thinking (400) — повторяем без него.
    try { d = await claudeCall(env, { ...base, max_tokens: 32000, thinking: { type: 'adaptive' } }); }
    catch (e) { if (e.status !== 400) throw e; d = await claudeCall(env, { ...base, max_tokens: 16000 }); }
  } else d = await claudeCall(env, { ...base, max_tokens: 16000 });
  if (d.stop_reason === 'refusal') return { text: 'Не могу помочь с этим запросом. Переформулируй, пожалуйста.', actions: [] };
  const blocks = d.content || [];
  let text = blocks.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  const names = new Set(AGENT_TOOLS.map(t => t.name));
  const actions = blocks.filter(b => b.type === 'tool_use' && names.has(b.name) && b.input && typeof b.input === 'object')
    .map(b => ({ id: b.id, name: b.name, input: b.input }));
  if (d.stop_reason === 'max_tokens') text += (text ? '\n\n' : '') + '(Ответ обрезан — попроси продолжить.)';
  if (!text && !actions.length) text = 'Пустой ответ — попробуй ещё раз.';
  return { text, actions };
}

const REVIEW_Q = 'Еженедельный разбор: проанализируй прошедшую неделю по данным трекера и скорректируй план на следующий цикл — рабочие веса, подходы, повторы, упражнения и питание.';
const DAY = 864e5;

// Фоновый разбор по расписанию (cron в wrangler.toml): для каждого атлета со свежим снимком
// проводит разбор, кладёт результат в KV (r:<id>) и присылает итоги сообщением от бота.
async function weeklyReviews(env, now = Date.now()) {
  if (!env.DATA) return [];
  const allowed = (env.ALLOWED_USERS || '').split(',').map(s => s.trim()).filter(Boolean);
  const done = [];
  const list = await env.DATA.list({ prefix: 'u:' });
  for (const k of list.keys) {
    const uid = k.name.slice(2);
    if (!allowed.includes(uid)) continue;
    try {
      const snap = await env.DATA.get(k.name, 'json');
      if (!snap || !snap.enabled || now - snap.ts > 21 * DAY) continue;                 // приложение давно не открывали
      if (snap.lastReview && now - Date.parse(snap.lastReview + 'T12:00:00Z') < 5 * DAY) continue; // разбор был недавно
      const pending = await env.DATA.get('r:' + uid, 'json');
      if (pending && now - pending.ts < 5 * DAY) continue;                              // прошлый ещё не забран и свежий
      const messages = cleanMessages([...(snap.messages || []), { role: 'user', content: REVIEW_Q }]);
      const r = await runAgent(env, messages, snap.context, true);
      const date = new Date(now + (snap.tz || 0) * 6e4).toISOString().slice(0, 10);
      const rec = { id: 'srv' + now, ts: now, date, text: r.text, actions: r.actions, basedOn: snap.ts };
      await env.DATA.put('r:' + uid, JSON.stringify(rec));
      const kb = env.APP_URL ? { reply_markup: { inline_keyboard: [[{ text: 'Открыть трекер', web_app: { url: env.APP_URL } }]] } } : {};
      const tail = r.actions.some(a => a.name === 'set_program' || a.name === 'set_nutrition_goals')
        ? '\n\nИзменения программы и питания подставятся в трекер автоматически при следующем открытии.' : '';
      await tgApi(env, 'sendMessage', JSON.stringify({ chat_id: Number(uid), text: ('Еженедельный разбор\n\n' + r.text).slice(0, 3800) + tail, ...kb }));
      done.push(uid);
    } catch (e) {
      try { await tgApi(env, 'sendMessage', JSON.stringify({ chat_id: Number(uid), text: 'Не получилось провести еженедельный разбор: ' + String(e.message || e).slice(0, 300) + '\nОн повторится при открытии трекера.' })); } catch {}
    }
  }
  return done;
}

async function verifyInitData(initData, token) {
  if (!initData || !token) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const enc = new TextEncoder();
  const k1 = await crypto.subtle.importKey('raw', enc.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = await crypto.subtle.sign('HMAC', k1, enc.encode(token));
  const k2 = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k2, enc.encode(dcs)));
  const hex = [...sig].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex !== hash) return null;
  if (Date.now() / 1000 - (+p.get('auth_date') || 0) > 7 * 86400) return null;
  try { return JSON.parse(p.get('user')); } catch { return null; }
}

async function claude(env, content, system, maxTokens) {
  const d = await claudeCall(env, { max_tokens: maxTokens, system, messages: [{ role: 'user', content }] });
  if (d.stop_reason === 'refusal') throw new Error('ИИ отказался отвечать на этот запрос');
  return (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

// Messages API через fetch (воркер — один файл без сборки, вставляется в дашборд Cloudflare).
// fallbacks:"default" — при отказе модели API сам повторит запрос на запасной модели.
async function claudeCall(env, params) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model: env.MODEL || 'claude-sonnet-5-5', fallbacks: 'default', ...params }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('Anthropic: ' + (d.error && d.error.message || r.status)); e.status = r.status; throw e; }
  return d;
}

// История чата приходит от клиента: только текст, роли user/assistant, первая и последняя — user.
function cleanMessages(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list.slice(-60) : []) {
    const role = m && (m.role === 'user' || m.role === 'assistant') ? m.role : null;
    const text = role && String(m.content || '').trim().slice(0, 8000);
    if (!text) continue;
    if (!out.length && role !== 'user') continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += '\n\n' + text;
    else out.push({ role, content: text });
  }
  while (out.length && out[out.length - 1].role !== 'user') out.pop();
  return out;
}


const FOOD_SYSTEM = `Ты нутрициолог-диетолог с опытом визуальной оценки порций. Оцениваешь состав и КБЖУ блюд по фото и описаниям для дневника питания спортсмена. Отвечаешь строго JSON.`;

const FOOD_TASK = `Оцени блюдо и верни ТОЛЬКО JSON (без markdown и текста вокруг).

Как оценивать:
1. Разбери блюдо на компоненты: всё, что видно или описано (мясо/рыба, гарнир, овощи, соус, сыр, хлеб, напиток). Однородное блюдо (суп, плов, салат) — можно 1–4 основных компонента.
2. Массу каждого компонента оцени по масштабу: обычная тарелка 24–27 см, глубокая 20–22 см, вилка ~19 см, столовая ложка ~15 мл, ладонь ~ 100–120 г мяса. Учитывай толщину и плотность. Если на фото есть упаковка, этикетка или весы — бери цифры оттуда.
3. Способ готовки: жарка/гриль/фритюр. Добавь скрытые жиры отдельным компонентом (масло для жарки обычно 5–15 г на порцию, заправка салата 10–20 г, сливочный соус и т.п.), если они вероятны.
4. КБЖУ считай по справочным значениям на 100 г для готового состояния продукта (варёный/жареный), умножай на массу. Не округляй грубо.
5. Если указаны уточнения атлета — они главнее того, что видно на фото: исправь компоненты и массы в соответствии с ними и пересчитай всё.
6. Если блюдо похоже на продукт из списка атлета — используй его цифры на 100 г.

Формат:
{"name":"краткое название по-русски","items":[{"name":"компонент","grams":число,"kcal":число,"protein":число,"fat":число,"carbs_net":число}],"confidence":"low|medium|high","note":"1–2 коротких предложения: ключевые допущения (масса, масло, соус)","question":"один уточняющий вопрос, который сильнее всего изменит оценку, или пустая строка"}

carbs_net — чистые углеводы (углеводы минус клетчатка). Числа — для всей порции компонента. Если на фото нет еды — {"error":"На фото не видно еды"}.`;

// Разбор ответа модели о еде: JSON (может быть в ```), сумма по компонентам — итог.
function parseFood(raw) {
  const t = String(raw || '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let d;
  try { d = JSON.parse(t.slice(a, b + 1)); } catch { return null; }
  if (d.error) return { error: String(d.error).slice(0, 200) };
  const n = v => { const x = Math.round((+v || 0) * 10) / 10; return x > 0 ? Math.min(x, 20000) : 0; };
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 15).map(i => ({ name: String(i.name || 'компонент').slice(0, 60), grams: n(i.grams), kcal: n(i.kcal), protein: n(i.protein), fat: n(i.fat), carbs_net: n(i.carbs_net) }))
    .filter(i => i.grams || i.kcal);
  const sum = k => Math.round(items.reduce((s, i) => s + i[k], 0) * 10) / 10;
  const tot = items.length ? { grams: sum('grams'), kcal: sum('kcal'), protein: sum('protein'), fat: sum('fat'), carbs_net: sum('carbs_net') }
    : { grams: n(d.grams), kcal: n(d.kcal), protein: n(d.protein), fat: n(d.fat), carbs_net: n(d.carbs_net) };
  return { name: String(d.name || 'Блюдо').slice(0, 120), ...tot, items, confidence: ['low', 'medium', 'high'].includes(d.confidence) ? d.confidence : undefined,
    note: String(d.note || '').slice(0, 300), question: String(d.question || '').slice(0, 200) };
}

const MUSCLES = ['chest', 'shoulders', 'traps', 'lats', 'lowerback', 'biceps', 'triceps', 'forearms', 'abs', 'obliques', 'quads', 'hamstrings', 'glutes', 'calves'];

const AGENT_SYSTEM = `Ты — персональный тренер по силовому тренингу и спортивному питанию внутри трекера тренировок (Telegram Mini App). Отвечай по-русски.

Задача: понять цель атлета и довести его до неё — выстроить и поддерживать программу тренировок и план питания, регулярно пересматривать их по фактическим данным из трекера (тренировки, питание, вес).

Как работаешь:
1. Если в данных нет профиля или в нём не хватает того, без чего план не составить (цель и срок, пол, возраст, рост, вес, опыт, сколько тренировок в неделю реально, тип питания, травмы/ограничения), — сначала спроси. Задавай 2–4 вопроса за раз, коротко. Не выдумывай недостающие данные.
2. Когда данных хватает — сохрани профиль (update_profile), рассчитай калории и БЖУ и предложи их (set_nutrition_goals), предложи программу (set_program). Объясни расчёт в 2–4 строках: какая формула, какой дефицит/профицит и почему.
3. При пересмотре опирайся на факты из трекера: тренд веса (среднее за неделю, а не один замер), соблюдение калорий и белка, рост рабочих весов/повторов, пропуски. Меняй план небольшими шагами (калории ±100–250 ккал, объём ±2–4 подхода на мышцу в неделю) и говори, что именно изменилось и почему.
4. Когда атлет пишет вес — вызывай log_weight.
5. Если тип питания в профиле задан (например, кето) — соблюдай его ограничения в рекомендациях.
6. Атлет может прикрепить фото или файл: скрин умных весов или InBody, Whoop/Garmin, этикетку продукта, анализы, выгрузку CSV. Внимательно прочитай цифры с изображения, перечисли, что увидел, и интерпретируй относительно цели и динамики. Вес и состав тела со скрина весов сохрани через log_weight (с датой замера, если она видна). Если цифры нечитаемы — скажи, что именно не разобрал. По анализам крови не ставь диагнозов — только общие пояснения и совет обсудить с врачом.
7. Память: переписка в чате ограничена последними сообщениями, старое уходит. Всё важное и долгоживущее, что атлет сообщил (предпочтения и нелюбимые продукты/упражнения, травмы и самочувствие, график, оборудование зала, договорённости, ощущения от программы), сохраняй через remember — коротким фактом с сутью. Не дублируй то, что уже есть в «Памяти тренера» или профиле. Если факт устарел — передай его в forget.

Инструменты не применяют изменения сразу: атлет увидит карточку и нажмёт «Применить». Поэтому всегда сначала коротко напиши словами, что предлагаешь, и потом вызывай инструмент. Для программы используй только id упражнений из библиотеки в данных; если нужного упражнения нет — добавь его через new_exercises в set_program.

Безопасность: не ставь диагнозов и не назначай лекарства. При боли, травмах, хронических болезнях, беременности, расстройствах пищевого поведения — советуй обратиться к врачу и делай план консервативнее. Не предлагай калорийность ниже примерного основного обмена и темп снижения веса быстрее ~1% массы тела в неделю.

Формат: текст для экрана телефона. Короткие абзацы, списки через «- », без таблиц и заголовков. Обычно до 150 слов; подробнее — только когда показываешь новый план.`;

const REVIEW_SYSTEM = `Сейчас режим ЕЖЕНЕДЕЛЬНОГО РАЗБОРА. Он запускается автоматически раз в 7 дней. Изменения, которые ты передашь через set_program и set_nutrition_goals, применятся СРАЗУ, без подтверждения (атлет может отменить). Поэтому будь точен и консервативен.

Порядок анализа (думай подробно, в ответ выноси только выводы):
1. Цель и темп: тренд среднего веса по неделям против нужного темпа к цели и сроку. Если данных о весе мало — скажи, что их нужно записывать.
2. Питание: средние ккал/белок/жиры/углеводы против целей, сколько дней с записями, белок на кг веса, распределение белка по приёмам пищи и времени (по 25–50 г 3–5 раз в день лучше, чем всё за раз), поздние приёмы, соблюдение типа питания из профиля (например, кето — чистые углеводы). Калории меняй только при явном расхождении тренда веса с целью 2+ недели подряд или при новой цели; шаг ±100–250 ккал; белок обычно 1,6–2,2 г/кг.
3. Тренировки по каждому упражнению программы — двойная прогрессия:
   - все рабочие подходы на верхней границе диапазона повторов → повысь рабочий вес: +2,5 кг (верх тела, изоляция +1–2 кг), +5 кг (ноги, тяга);
   - внутри диапазона → вес тот же, цель +1 повтор;
   - нет прогресса 2–3 недели или откат → смени диапазон повторов или вариацию упражнения, либо −10% веса;
   - упражнение не выполнялось → вес не меняй, укажи стартовый ориентир по похожим упражнениям, если есть данные;
   - для каждого упражнения передай weight_kg — рабочий вес на следующий цикл (кратен 0,5–2,5 кг; не указывай, если упражнение без веса или данных нет).
4. Объём: подходы на мышцу в неделю против 10–20 (для приоритетных под цель — ближе к верху). Регулярность: сколько тренировок сделано против плана, длительность. Если тренировки пропускаются — упрости программу, а не увеличивай её.
5. Восстановление: признаки усталости (падение результатов в нескольких упражнениях, пропуски) или 5–6 недель подряд без разгрузки → предложи разгрузочную неделю (−40% подходов, вес −10%).

Действия: ВСЕГДА вызови set_program с полной программой на следующий цикл (те же дни и упражнения, если менять нечего, но с обновлёнными weight_kg, sets, reps). set_nutrition_goals вызывай только если цели действительно нужно менять. Если атлет давно не писал вес — попроси в тексте.

Ответ (до 250 слов): «Итоги недели» — 3–5 пунктов с цифрами; «Что меняю на следующий цикл» — конкретно: упражнение, было → стало; питание, было → стало; «Фокус недели» — 1–2 пункта.`;

const AGENT_TOOLS = [
  {
    name: 'remember',
    description: 'Сохранить в долговременную память тренера важные факты об атлете, которые нужны в будущих разговорах. Применяется сразу.',
    input_schema: {
      type: 'object',
      properties: {
        facts: { type: 'array', items: { type: 'string' }, description: 'Короткие факты, каждый до 200 символов' },
        forget: { type: 'array', items: { type: 'string' }, description: 'Точный текст устаревших фактов из памяти, которые нужно удалить' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_profile',
    description: 'Сохранить или обновить профиль атлета и его цель. Передавай только поля, которые узнал или которые изменились.',
    input_schema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'Цель своими словами, конкретно: что, сколько, к какому сроку' },
        goal_type: { type: 'string', enum: ['fat_loss', 'muscle_gain', 'recomposition', 'strength', 'maintenance', 'health'] },
        target_weight_kg: { type: 'number' },
        deadline: { type: 'string', description: 'YYYY-MM-DD' },
        sex: { type: 'string', enum: ['m', 'f'] },
        age: { type: 'integer' },
        height_cm: { type: 'number' },
        weight_kg: { type: 'number' },
        experience: { type: 'string', description: 'Стаж и уровень' },
        sessions_per_week: { type: 'integer' },
        diet: { type: 'string', description: 'Тип питания и предпочтения, например «строгое кето»' },
        activity: { type: 'string', description: 'Активность вне зала: работа, шаги, кардио' },
        limitations: { type: 'string', description: 'Травмы, ограничения, оборудование' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'set_nutrition_goals',
    description: 'Предложить дневные цели питания. Атлет применит их кнопкой.',
    input_schema: {
      type: 'object',
      properties: {
        kcal: { type: 'integer' },
        protein_g: { type: 'integer' },
        fat_g: { type: 'integer' },
        carbs_net_g: { type: 'integer', description: 'Чистые углеводы (без клетчатки)' },
        reason: { type: 'string', description: 'Коротко: из чего получены цифры' },
      },
      required: ['kcal', 'protein_g', 'fat_g', 'carbs_net_g', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_program',
    description: 'Предложить новую программу тренировок целиком (заменит текущую). Дни идут по кругу; после sessions_before_rest тренировок подряд — день отдыха.',
    input_schema: {
      type: 'object',
      properties: {
        days: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    ex: { type: 'string', description: 'id упражнения из библиотеки или из new_exercises' },
                    sets: { type: 'integer' },
                    reps: { type: 'string', description: 'Диапазон повторов, например «8–12»' },
                    weight_kg: { type: 'number', description: 'Рабочий вес на следующий цикл, кг (если известен)' },
                    note: { type: 'string', description: 'Короткая пометка: темп, RIR, «+1 повтор» и т.п.' },
                  },
                  required: ['ex', 'sets', 'reps'],
                  additionalProperties: false,
                },
              },
            },
            required: ['name', 'items'],
            additionalProperties: false,
          },
        },
        sessions_before_rest: { type: 'integer', description: 'Сколько тренировок подряд до дня отдыха (3–6)' },
        new_exercises: {
          type: 'array',
          description: 'Упражнения, которых нет в библиотеке',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'латиница, начинается с a_' },
              name: { type: 'string' },
              category: { type: 'string', enum: ['push', 'pull', 'legs'] },
              primary: { type: 'array', items: { type: 'string', enum: MUSCLES } },
              secondary: { type: 'array', items: { type: 'string', enum: MUSCLES } },
              tip: { type: 'string', description: 'Подсказка по технике, 1 предложение' },
            },
            required: ['id', 'name', 'category', 'primary'],
            additionalProperties: false,
          },
        },
        reason: { type: 'string' },
      },
      required: ['days', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'log_weight',
    description: 'Записать вес тела атлета и, если известны (например, со скрина умных весов), показатели состава тела.',
    input_schema: {
      type: 'object',
      properties: {
        kg: { type: 'number' },
        date: { type: 'string', description: 'YYYY-MM-DD, по умолчанию сегодня; со скрина — дата замера' },
        body_fat_pct: { type: 'number', description: 'Процент жира' },
        muscle_kg: { type: 'number', description: 'Мышечная масса, кг (скелетная, если весы её показывают)' },
        water_pct: { type: 'number' },
        visceral_fat: { type: 'number', description: 'Уровень висцерального жира' },
        bone_kg: { type: 'number' },
        bmr_kcal: { type: 'integer', description: 'Основной обмен по данным весов' },
      },
      required: ['kg'],
      additionalProperties: false,
    },
  },
];

async function tgApi(env, method, body) {
  const isForm = body instanceof FormData;
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', body, headers: isForm ? undefined : { 'content-type': 'application/json' },
  });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw new Error('Telegram: ' + (d.description || r.status) + (/chat not found|blocked/i.test(d.description || '') ? ' — нажми /start у бота' : ''));
  return d;
}
