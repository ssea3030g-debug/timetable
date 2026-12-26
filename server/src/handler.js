// 시간표 서버 요청 처리 (Cloudflare 전용 코드와 분리해서 node 로 시험할 수 있게 함)
//   GET /health   연결 확인
//   GET /state    내 코드로 저장된 시간표 데이터 (없으면 404)
//   PUT /state    내 코드로 시간표 데이터 저장
//   DELETE /state 내 코드로 저장된 시간표를 서버에서 지움 (모두의 시간표 목록에서도 내려감)
//   GET /public       '모두의 시간표'에 공개된 사람 목록 (누구나, 읽기 전용)
//   GET /public/<id>  공개된 시간표 하나 (누구나, 읽기 전용)
//   POST /public/sync 저장 칸 id 목록({ids:[...]})을 받아 그 칸의 시간표를 공개 목록에 올림 (배포 때 예전 저장분까지 모두 올리는 용도)
//   GET /push/key     알림 구독에 쓰는 서버 공개 열쇠
//   PUT·DELETE /push  내 코드로 이 기기의 알림 켜기·끄기 (알림 시각은 src/remind.js, 보내기는 src/push.js)
// 시간표를 저장하거나 불러올 때(GET/PUT /state) 서버가 '모두의 시간표' 목록에도 자동으로 올려 둠(앱 버전과 상관없이 모두).
// 올라가는 것: 이름(= 그 사람의 코드), 담은 수업, 신청 상태, 직접 추가한 학원 수업, 내 일정(자습·메모 등). 날짜별 계획(pl). 후보 표시와 했는지 체크(dn)는 올라가지 않음.
// 사용자마다 자기 "코드"(예: 0310손서영)를 앱에 적으면 그 코드의 SHA-256 값이 저장 칸 이름이 됨.
// 코드 자체는 서버에 저장하지 않고, 같은 코드를 아는 사람만 같은 칸에 읽고 쓸 수 있음.
// 일반 설정(wrangler.toml [vars]): ALLOWED_ORIGINS
import '../../timetable-app/plan.js';
import { okSub } from './push.js';
export const MAX_BYTES = 300000;
export const MIN_CODE = 4, MAX_CODE = 100;

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = !allowed.length || !origin || allowed.includes(origin);
  return {
    ok,
    headers: {
      'Access-Control-Allow-Origin': allowed.length ? (allowed.includes(origin) ? origin : allowed[0]) : '*',
      'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-App-Key, X-Notice',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin'
    }
  };
}

const json = (data, status, headers) =>
  new Response(JSON.stringify(data), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').slice(0, n);
const okTime = v => typeof v === 'string' && /^\d\d:\d\d$/.test(v);
const DAYS = '월화수목금토일';
const days = a => (Array.isArray(a) ? a : []).filter(d => typeof d === 'string' && d.length === 1 && DAYS.includes(d)).slice(0, 7);

// 공개용 시간표에서 허용한 필드만 남기고 길이를 제한 (HTML 이나 엉뚱한 값이 섞이지 않게)
export function cleanPublic(body) {
  if (!body || typeof body !== 'object') return null;
  const name = str(body.name, 20).trim() || '익명';
  const s = body.state;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  const on = {};
  for (const [k, v] of Object.entries(s.on && typeof s.on === 'object' ? s.on : {})) {
    if (v === true && k.length <= 30 && Object.keys(on).length < 800) on[str(k, 30)] = true;
  }
  const ov = {};
  for (const [k, v] of Object.entries(s.ov && typeof s.ov === 'object' ? s.ov : {})) {
    if (!v || typeof v !== 'object' || k.length > 30 || Object.keys(ov).length >= 800) continue;
    if (!['c', 'w', 'ok'].includes(v.st)) continue;
    ov[str(k, 30)] = { st: v.st, closed: !!v.closed, ...(Number.isFinite(v.q) ? { q: v.q } : {}) };
  }
  const uc = (Array.isArray(s.uc) ? s.uc : []).slice(0, 200).filter(c => c && typeof c === 'object' && okTime(c.a) && okTime(c.b) && days(c.days).length).map(c => ({
    id: str(c.id, 24), s: str(c.s, 8), t: str(c.t, 30), d: str(c.d, 60), ac: str(c.ac, 20), k: c.k === '특강' ? '특강' : '정규반',
    n: str(c.n, 6), sd: /^\d{4}-\d\d-\d\d$/.test(c.sd || '') ? c.sd : '', a: c.a, b: c.b, days: days(c.days)
  }));
  const cu = (Array.isArray(s.cu) ? s.cu : []).slice(0, 100).filter(c => c && typeof c === 'object' && okTime(c.a) && okTime(c.b) && days(c.days).length).map(c => ({
    id: str(c.id, 24), s: str(c.s, 8), d: str(c.d, 30), note: str(c.note, 40), a: c.a, b: c.b, days: days(c.days)
  }));
  const pl = globalThis.Plan.clean(s.pl);
  return { name, state: { v: 1, on, ov, uc, cu, ...(pl ? { pl: { ...pl, msg: '' } } : {}) } };
}

async function sha256hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 공개 목록에서 쓰는 id: 저장 칸(Durable Object)의 id 로 만듦.
// 코드를 몰라도 Cloudflare 에 저장된 칸 목록만으로 예전에 저장된 시간표까지 올릴 수 있게 (POST /public/sync)
const pubIdOf = async doId => (await sha256hex('pub:' + doId)).slice(0, 16);
const pubIdForCode = async (env, code) => pubIdOf(env.STATE.idFromName(await slotName(code)).toString());

// 저장된 시간표를 공개 목록(Registry)에 올림. 실패해도 저장·불러오기에는 영향 없음.
// name: 목록에 보일 이름 = 그 사람의 코드. 코드를 모를 때(POST /public/sync)는 이미 올라간 이름을 그대로 두고, 처음이면 '익명 xxxx'.
async function mirror(env, pid, data, name) {
  try {
    if (!env.REGISTRY || !data || typeof data !== 'object') return;
    const clean = cleanPublic({ name: '', state: data });
    if (!clean) return;
    const reg = env.REGISTRY.get(env.REGISTRY.idFromName('main'));
    let display = str(name, 100).trim();
    if (!display) {
      const old = await reg.fetch('https://registry/get?id=' + pid, { method: 'GET' });
      try { display = old.status === 200 ? String(JSON.parse(await old.text()).name || '') : ''; } catch { display = ''; }
      display = display || '익명 ' + pid.slice(0, 4);
    }
    const t = Number.isFinite(data.t) && data.t > 0 ? data.t : Date.now();
    await reg.fetch('https://registry/put', {
      method: 'PUT',
      body: JSON.stringify({ id: pid, meta: { id: pid, name: display, t, n: Object.keys(clean.state.on).filter(k => !k.startsWith('u')).length }, data: JSON.stringify({ name: display, t, state: clean.state }) })
    });
  } catch { /* 공개 목록 실패는 무시 */ }
}

async function slotName(code) {
  // 한글 코드는 기기마다 글자 조합 방식이 다를 수 있어 NFC 로 통일
  const data = new TextEncoder().encode('timetable:' + code.normalize('NFC').trim());
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function handle(req, env) {
  const url = new URL(req.url);
  const c = cors(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c.headers });
  if (url.pathname === '/health' && req.method === 'GET') return json({ ok: true }, 200, c.headers);
  if (!c.ok) return json({ error: '허용되지 않은 주소에서 온 요청이에요.' }, 403, c.headers);

  // 요청 제한: 학교 와이파이·통신사 망에서는 여러 학생이 같은 IP 를 써서, IP 하나로 모든 요청을 묶으면 서로 막힘.
  //  - 공개 목록 읽기(GET /public…)는 읽기 전용이라 제한하지 않음
  //  - 저장(PUT /state)은 코드(저장 칸)마다 따로 셈 → 다른 학생 때문에 저장이 막히지 않음
  //  - 불러오기(GET /state)·지우기는 코드 맞히기를 막으려고 IP 마다 셈
  const limited = async key => {
    if (!env.LIMITER) return false;
    const { success } = await env.LIMITER.limit({ key });
    return !success;
  };
  const tooMany = () => json({ error: '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.' }, 429, { ...c.headers, 'Retry-After': '20' });
  const ip = req.headers.get('CF-Connecting-IP') || 'anon';
  const isPublicRead = req.method === 'GET' && (url.pathname === '/public' || url.pathname.startsWith('/public/'));
  if (!isPublicRead && !(url.pathname === '/state' && req.method === 'PUT') && await limited('ip:' + ip)) return tooMany();

  const reg = () => env.REGISTRY.get(env.REGISTRY.idFromName('main'));
  if (url.pathname === '/public' && req.method === 'GET') {
    const r = await reg().fetch('https://registry/list', { method: 'GET' });
    return json({ items: await r.json() }, 200, { ...c.headers, 'Cache-Control': 'no-store' });
  }
  if (url.pathname.startsWith('/public/') && req.method === 'GET') {
    const id = url.pathname.slice(8);
    if (!/^[0-9a-f]{16}$/.test(id)) return json({ error: '없는 주소예요.' }, 404, c.headers);
    const r = await reg().fetch('https://registry/get?id=' + id, { method: 'GET' });
    if (r.status === 404) return json({ error: '공개된 시간표가 없어요.' }, 404, c.headers);
    const d = JSON.parse(await r.text());
    return json({ id, ...d }, 200, { ...c.headers, 'Cache-Control': 'no-store' });
  }

  if (url.pathname === '/public/sync' && req.method === 'POST') {
    // 이미 저장된 시간표를 모두 공개 목록에 올림. 하는 일은 '저장된 것을 공개'뿐이라 코드 없이 받음.
    let ids;
    try { ids = (await req.json()).ids; } catch { ids = null; }
    if (!Array.isArray(ids)) return json({ error: 'ids 목록이 필요해요.' }, 400, c.headers);
    let added = 0;
    for (const id of ids.slice(0, 50)) {
      if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) continue;
      try {
        const r = await env.STATE.get(env.STATE.idFromString(id)).fetch('https://store/state', { method: 'GET' });
        if (r.status !== 200) continue;
        await mirror(env, await pubIdOf(id), JSON.parse(await r.text()));
        added++;
      } catch { /* 없는 칸·깨진 데이터는 건너뜀 */ }
    }
    return json({ ok: true, added }, 200, c.headers);
  }

  if (url.pathname === '/push/key' && req.method === 'GET') {
    const k = await (await reg().fetch('https://registry/vapid', { method: 'GET' })).json();
    return json({ key: k.pub }, 200, c.headers);
  }

  let code = req.headers.get('X-App-Key') || '';
  try { code = decodeURIComponent(code); } catch { /* 그대로 사용 */ } // 앱이 한글 코드를 인코딩해서 보냄
  code = code.normalize('NFC').trim();
  if (code.length < MIN_CODE) return json({ error: `코드를 ${MIN_CODE}글자 이상 적어 주세요.` }, 401, c.headers);
  if (code.length > MAX_CODE) return json({ error: '코드가 너무 길어요.' }, 401, c.headers);

  if (url.pathname === '/public' && req.method === 'DELETE') { // 관리용: 내 코드로 공개 목록에서 내 항목 지우기 (다시 저장하면 다시 올라감)
    const pid = await pubIdForCode(env, code);
    await reg().fetch('https://registry/del?id=' + pid, { method: 'DELETE' });
    return json({ ok: true }, 200, c.headers);
  }
  if (url.pathname === '/push' && (req.method === 'PUT' || req.method === 'DELETE')) {
    let s;
    try { s = await req.json(); } catch { s = null; }
    if (req.method === 'PUT' ? !okSub(s, env.PUSH_TEST_HOST) : !s || typeof s.endpoint !== 'string') return json({ error: '올바른 알림 구독이 아니에요.' }, 400, c.headers);
    await env.STATE.get(env.STATE.idFromName(await slotName(code))).fetch('https://store/subs', { method: req.method, body: JSON.stringify(s) });
    return json({ ok: true }, 200, c.headers);
  }
  if (url.pathname !== '/state') return json({ error: '없는 주소예요.' }, 404, c.headers);
  const stub = env.STATE.get(env.STATE.idFromName(await slotName(code)));

  if (req.method === 'GET') {
    const r = await stub.fetch('https://store/state', { method: 'GET' });
    if (r.status === 404) return json({ error: '저장된 내용이 아직 없어요.' }, 404, c.headers);
    const text = await r.text();
    try { await mirror(env, await pubIdForCode(env, code), JSON.parse(text), code); } catch { /* 무시 */ }
    return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...c.headers } });
  }
  if (req.method === 'PUT') {
    if (await limited('put:' + (await slotName(code)))) return tooMany();
    const body = await req.text();
    if (body.length > MAX_BYTES) return json({ error: '내용이 너무 커요.' }, 413, c.headers);
    let data;
    try { data = JSON.parse(body); } catch { return json({ error: 'JSON 형식이 아니에요.' }, 400, c.headers); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: '올바른 시간표 데이터가 아니에요.' }, 400, c.headers);
    const saved = await stub.fetch('https://store/state', { method: 'PUT', body: JSON.stringify(data) });
    await mirror(env, await pubIdForCode(env, code), await saved.json(), code);
    return json({ ok: true }, 200, c.headers);
  }
  if (req.method === 'DELETE') {
    await stub.fetch('https://store/state', { method: 'DELETE' });
    await reg().fetch('https://registry/del?id=' + (await pubIdForCode(env, code)), { method: 'DELETE' });
    return json({ ok: true }, 200, c.headers);
  }
  return json({ error: '지원하지 않는 방식이에요.' }, 405, c.headers);
}
