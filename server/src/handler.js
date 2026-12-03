// 시간표 서버 요청 처리 (Cloudflare 전용 코드와 분리해서 node 로 시험할 수 있게 함)
//   GET /health   연결 확인
//   GET /state    내 코드로 저장된 시간표 데이터 (없으면 404)
//   PUT /state    내 코드로 시간표 데이터 저장
//   GET /public       '모두의 시간표'에 공개된 사람 목록 (누구나, 읽기 전용)
//   GET /public/<id>  공개된 시간표 하나 (누구나, 읽기 전용)
//   PUT /public       내 코드로 내 시간표를 공개(또는 갱신) — 공개 이름과 담은 수업만 올라감
//   DELETE /public    내 코드로 공개 내리기
// 사용자마다 자기 "코드"(예: 0310손서영)를 앱에 적으면 그 코드의 SHA-256 값이 저장 칸 이름이 됨.
// 코드 자체는 서버에 저장하지 않고, 같은 코드를 아는 사람만 같은 칸에 읽고 쓸 수 있음.
// 일반 설정(wrangler.toml [vars]): ALLOWED_ORIGINS
export const MAX_BYTES = 300000;
export const MIN_CODE = 4, MAX_CODE = 100;
export const MAX_PUBLIC_BYTES = 200000;

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = !allowed.length || !origin || allowed.includes(origin);
  return {
    ok,
    headers: {
      'Access-Control-Allow-Origin': allowed.length ? (allowed.includes(origin) ? origin : allowed[0]) : '*',
      'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-App-Key',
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
  return { name, state: { v: 1, on, ov, uc, cu } };
}

async function sha256hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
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

  if (env.LIMITER) {
    const key = req.headers.get('CF-Connecting-IP') || 'anon';
    const { success } = await env.LIMITER.limit({ key });
    if (!success) return json({ error: '요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.' }, 429, c.headers);
  }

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

  let code = req.headers.get('X-App-Key') || '';
  try { code = decodeURIComponent(code); } catch { /* 그대로 사용 */ } // 앱이 한글 코드를 인코딩해서 보냄
  code = code.normalize('NFC').trim();
  if (code.length < MIN_CODE) return json({ error: `코드를 ${MIN_CODE}글자 이상 적어 주세요.` }, 401, c.headers);
  if (code.length > MAX_CODE) return json({ error: '코드가 너무 길어요.' }, 401, c.headers);

  if (url.pathname === '/public') {
    const pid = (await sha256hex('pub:' + code)).slice(0, 16);
    if (req.method === 'DELETE') {
      await reg().fetch('https://registry/del?id=' + pid, { method: 'DELETE' });
      return json({ ok: true }, 200, c.headers);
    }
    if (req.method === 'PUT') {
      const body = await req.text();
      if (body.length > MAX_PUBLIC_BYTES) return json({ error: '내용이 너무 커요.' }, 413, c.headers);
      let parsed;
      try { parsed = JSON.parse(body); } catch { return json({ error: 'JSON 형식이 아니에요.' }, 400, c.headers); }
      const clean = cleanPublic(parsed);
      if (!clean) return json({ error: '공개할 이름과 시간표를 확인해 주세요.' }, 400, c.headers);
      const t = Date.now();
      const display = clean.name === '익명' ? '익명 ' + pid.slice(0, 4) : clean.name; // 이름이 없으면 칸마다 다른 익명 이름
      const r = await reg().fetch('https://registry/put', {
        method: 'PUT',
        body: JSON.stringify({ id: pid, meta: { id: pid, name: display, t, n: Object.keys(clean.state.on).length }, data: JSON.stringify({ name: display, t, state: clean.state }) })
      });
      if (r.status === 507) return json({ error: '공개 목록이 가득 찼어요.' }, 507, c.headers);
      return json({ ok: true, id: pid }, 200, c.headers);
    }
    return json({ error: '지원하지 않는 방식이에요.' }, 405, c.headers);
  }
  if (url.pathname !== '/state') return json({ error: '없는 주소예요.' }, 404, c.headers);
  const stub = env.STATE.get(env.STATE.idFromName(await slotName(code)));

  if (req.method === 'GET') {
    const r = await stub.fetch('https://store/state', { method: 'GET' });
    if (r.status === 404) return json({ error: '저장된 내용이 아직 없어요.' }, 404, c.headers);
    return new Response(await r.text(), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...c.headers } });
  }
  if (req.method === 'PUT') {
    const body = await req.text();
    if (body.length > MAX_BYTES) return json({ error: '내용이 너무 커요.' }, 413, c.headers);
    let data;
    try { data = JSON.parse(body); } catch { return json({ error: 'JSON 형식이 아니에요.' }, 400, c.headers); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: '올바른 시간표 데이터가 아니에요.' }, 400, c.headers);
    await stub.fetch('https://store/state', { method: 'PUT', body: JSON.stringify(data) });
    return json({ ok: true }, 200, c.headers);
  }
  return json({ error: '지원하지 않는 방식이에요.' }, 405, c.headers);
}
