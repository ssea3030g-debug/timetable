import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, cleanPublic } from '../src/handler.js';
import { keepPlan, reminders, due, nextAt } from '../src/remind.js';
import { encrypt, okSub, vapid, newKeys, unb64u, b64u } from '../src/push.js';

// 가짜 Durable Object: 이름(코드 해시)마다 메모리 칸을 따로 가짐
function fakeState() {
  const slots = {};
  return {
    idFromName: name => name,
    idFromString: id => id,
    get: id => ({
      fetch: async (_u, init) => {
        if (init.method === 'PUT') { slots[id] = JSON.stringify(keepPlan(JSON.parse(slots[id] || 'null'), JSON.parse(init.body))); return new Response(slots[id]); }
        if (init.method === 'DELETE') { delete slots[id]; return new Response('{"ok":true}'); }
        return slots[id] ? new Response(slots[id]) : new Response('{}', { status: 404 });
      }
    })
  };
}
const ORIGIN = 'https://ssea3030g-debug.github.io';
// 가짜 Registry: 공개 목록 (실제 Registry 와 같은 주소·응답 형식)
function fakeRegistry(max = 300) {
  const m = {}, p = {};
  return {
    idFromName: () => 'main',
    get: () => ({
      fetch: async (u, init) => {
        const url = new URL(u);
        if (url.pathname === '/list') return new Response(JSON.stringify(Object.values(m).sort((a, b) => b.t - a.t)));
        if (url.pathname === '/get') return p[url.searchParams.get('id')] ? new Response(p[url.searchParams.get('id')]) : new Response('{}', { status: 404 });
        if (url.pathname === '/put') {
          const { id, meta, data } = JSON.parse(init.body);
          if (!m[id] && Object.keys(m).length >= max) return new Response('{"error":"full"}', { status: 507 });
          m[id] = meta; p[id] = data; return new Response('{"ok":true}');
        }
        if (url.pathname === '/del') { const id = url.searchParams.get('id'); delete m[id]; delete p[id]; return new Response('{"ok":true}'); }
        return new Response('', { status: 405 });
      }
    })
  };
}
const mk = (over = {}) => ({ ALLOWED_ORIGINS: ORIGIN, STATE: fakeState(), REGISTRY: fakeRegistry(), ...over });
const req = (path, { method = 'GET', code = '0310손서영', origin = ORIGIN, body, notice = true } = {}) =>
  new Request('https://x.workers.dev' + path, { method, body, headers: { Origin: origin, 'X-App-Key': encodeURIComponent(code), 'Content-Type': 'application/json', ...(notice ? { 'X-Notice': '2' } : {}) } });
const DATA = { v: 1, t: 123, on: { a1: true }, ov: {}, cu: [] };

test('health 는 코드 없이도 열림', async () => {
  const r = await handle(req('/health', { code: '' }), mk());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});
test('코드가 너무 짧거나 비어 있으면 401', async () => {
  assert.equal((await handle(req('/state', { code: '' }), mk())).status, 401);
  assert.equal((await handle(req('/state', { code: 'abc' }), mk())).status, 401);
  assert.equal((await handle(req('/state', { code: 'a'.repeat(101) }), mk())).status, 401);
});
test('허용되지 않은 주소는 403', async () => {
  const r = await handle(req('/state', { origin: 'https://evil.example' }), mk());
  assert.equal(r.status, 403);
});
test('저장 전에는 404, 저장 후에는 같은 코드로 같은 내용을 돌려줌', async () => {
  const env = mk();
  assert.equal((await handle(req('/state'), env)).status, 404);
  const put = await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA) }), env);
  assert.equal(put.status, 200);
  const got = await handle(req('/state'), env);
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), DATA);
});
test('코드마다 저장 칸이 따로이고, 다른 코드로는 내용이 보이지 않음', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA) }), env);
  const other = { ...DATA, t: 999, on: { a2: true } };
  await handle(req('/state', { code: '1111김철수', method: 'PUT', body: JSON.stringify(other) }), env);
  assert.deepEqual(await (await handle(req('/state'), env)).json(), DATA);
  assert.deepEqual(await (await handle(req('/state', { code: '1111김철수' }), env)).json(), other);
  assert.equal((await handle(req('/state', { code: '0310손서영 ' + 'x' }), env)).status, 404);
});
test('앞뒤 공백과 한글 조합 방식 차이는 같은 코드로 취급', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA) }), env);
  const nfd = '0310손서영'.normalize('NFD');
  assert.notEqual(nfd, '0310손서영');
  assert.equal((await handle(req('/state', { code: nfd }), env)).status, 200);
  assert.equal((await handle(req('/state', { code: '  0310손서영  ' }), env)).status, 200);
});
test('JSON 이 아니거나 너무 크면 거절', async () => {
  const env = mk();
  assert.equal((await handle(req('/state', { method: 'PUT', body: 'abc' }), env)).status, 400);
  assert.equal((await handle(req('/state', { method: 'PUT', body: '[1]' }), env)).status, 400);
  assert.equal((await handle(req('/state', { method: 'PUT', body: JSON.stringify({ x: 'a'.repeat(310000) }) }), env)).status, 413);
});
test('OPTIONS 는 CORS 헤더와 함께 204', async () => {
  const r = await handle(new Request('https://x.workers.dev/state', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), mk());
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(r.headers.get('Access-Control-Allow-Headers'), /X-App-Key/);
});
test('요청 제한에 걸리면 429', async () => {
  const r = await handle(req('/state'), mk({ LIMITER: { limit: async () => ({ success: false }) } }));
  assert.equal(r.status, 429);
});
test('요청 제한: 공개 목록 읽기는 제한 없음, 저장은 코드마다, 불러오기는 IP 마다 셈', async () => {
  const keys = [];
  const env = mk({ LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: !key.startsWith('ip:') }; } } });
  assert.equal((await handle(new Request('https://x.workers.dev/public', { headers: { Origin: ORIGIN } }), env)).status, 200);
  assert.deepEqual(keys, []);
  const put = await handle(req('/state', { method: 'PUT', body: '{"v":1}' }), env);
  assert.equal(put.status, 200);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^put:[0-9a-f]{64}$/);
  assert.equal((await handle(req('/state'), env)).status, 429);
  assert.match(keys[1], /^ip:/);
});

test('DELETE /state: 내 코드의 시간표를 서버와 공개 목록에서 지우고, 다른 코드는 그대로', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify({ v: 1, t: 1, on: { a1: true } }) }), env);
  await handle(req('/state', { method: 'PUT', code: '다른사람코드', body: JSON.stringify({ v: 1, t: 2, on: {} }) }), env);
  assert.equal((await (await handle(new Request('https://x.workers.dev/public', { headers: { Origin: ORIGIN } }), env)).json()).items.length, 2);
  assert.equal((await handle(req('/state', { method: 'DELETE' }), env)).status, 200);
  assert.equal((await handle(req('/state'), env)).status, 404);
  assert.equal((await handle(req('/state', { code: '다른사람코드' }), env)).status, 200);
  const items = (await (await handle(new Request('https://x.workers.dev/public', { headers: { Origin: ORIGIN } }), env)).json()).items;
  assert.deepEqual(items.map(i => i.name), ['다른사람코드']);
});

const DATA2 = { v: 1, t: 1700000000000, on: { a1: true, x1: true, u1: true }, ov: { a1: { st: 'ok', closed: false } },
  uc: [{ id: 'x1', s: 'eng', t: '김쌤', d: '수능 영어', ac: '우리학원', k: '정규반', n: '10', sd: '2027-01-02', a: '14:00', b: '17:00', days: ['토'] }],
  cu: [{ id: 'u1', s: 'my', d: '자습 메모', note: '비밀', a: '10:00', b: '12:00', days: ['월'] }], cd: ['a1'] };
const pubReq = (path, o = {}) => new Request('https://x.workers.dev' + path, { method: 'GET', headers: { Origin: ORIGIN } });
const listOf = async env => (await (await handle(pubReq('/public'), env)).json()).items;

test('공개 목록은 코드 없이 열리고 처음에는 비어 있음', async () => {
  assert.deepEqual(await listOf(mk()), []);
});
test('시간표를 저장하면 자동으로 공개 목록에 코드 이름으로 올라감', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env);
  const items = await listOf(env);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, '0310손서영');
  assert.equal(items[0].n, 2);
  assert.equal(items[0].t, 1700000000000);
});
test('공개 본문에는 학원 수업·내 일정이 들어가고 후보 표시는 들어가지 않음', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env);
  const id = (await listOf(env))[0].id;
  const one = await (await handle(pubReq('/public/' + id), env)).json();
  assert.equal(one.state.uc[0].d, '수능 영어');
  assert.equal(one.state.cu[0].d, '자습 메모');
  assert.equal(one.state.cu[0].note, '비밀');
  assert.equal(one.state.on.u1, true);
  assert.equal('cd' in one.state, false);
  assert.equal(one.name, '0310손서영');
});
test('예전에 저장된 칸은 불러오기만 해도 공개 목록에 올라감', async () => {
  const env = mk();
  const stub = env.STATE.get(env.STATE.idFromName('아무'));
  // 같은 코드 칸에 직접 넣어 두기 (공개 목록에는 아직 없음)
  const code = '0310손서영';
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('timetable:' + code)))].map(b => b.toString(16).padStart(2, '0')).join('');
  await env.STATE.get(hash).fetch('https://store/state', { method: 'PUT', body: JSON.stringify(DATA2) });
  assert.deepEqual(await listOf(env), []);
  assert.equal((await handle(req('/state'), env)).status, 200);
  assert.equal((await listOf(env)).length, 1);
});
test('코드마다 공개 항목이 따로이고 같은 코드로 다시 저장하면 한 줄만 갱신됨', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env);
  await handle(req('/state', { method: 'PUT', body: JSON.stringify({ ...DATA2, t: 1800000000000, on: { a1: true } }) }), env);
  await handle(req('/state', { code: '1111김철수', method: 'PUT', body: JSON.stringify(DATA2) }), env);
  const items = await listOf(env);
  assert.equal(items.length, 2);
  assert.notEqual(items[0].name, items[1].name);
  assert.equal(items.find(i => i.t === 1800000000000).n, 1);
});
test('PUT /public 은 없고, 내 코드로 내 공개 항목만 지울 수 있음(다시 저장하면 다시 올라감)', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env);
  await handle(req('/state', { code: '1111김철수', method: 'PUT', body: JSON.stringify(DATA2) }), env);
  const hdr = code => ({ Origin: ORIGIN, 'X-App-Key': encodeURIComponent(code) });
  assert.equal((await handle(new Request('https://x.workers.dev/public', { method: 'PUT', body: '{}', headers: hdr('0310손서영') }), env)).status, 404);
  assert.equal((await handle(new Request('https://x.workers.dev/public', { method: 'DELETE', headers: hdr('0310손서영') }), env)).status, 200);
  assert.equal((await listOf(env)).length, 1);
  assert.equal((await handle(new Request('https://x.workers.dev/public', { method: 'DELETE', headers: hdr('ab') }), env)).status, 401);
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env);
  assert.equal((await listOf(env)).length, 2);
});
test('공개 목록이 가득 차도 저장은 정상으로 됨', async () => {
  const env = mk({ REGISTRY: fakeRegistry(0) });
  assert.equal((await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env)).status, 200);
  assert.deepEqual(await listOf(env), []);
});
test('없는 공개 번호는 404', async () => {
  assert.equal((await handle(pubReq('/public/zzzz'), mk())).status, 404);
  assert.equal((await handle(pubReq('/public/0000000000000000'), mk())).status, 404);
});
test('공개 내용은 허용한 필드만 남고 HTML 글자는 제거됨', async () => {
  const dirty = { name: '<b>서영</b>', state: { on: { a1: true, bad: false }, ov: { a1: { st: 'hack', closed: false }, a2: { st: 'w', closed: 1, q: 5 } }, uc: [{ id: 'x', s: 'eng', t: '<img src=x>', d: 'ok', a: '14:00', b: '17:00', days: ['토', '없음'] }, { id: 'bad', a: 'x', b: 'y', days: ['토'] }], cu: 'nope', secret: 'x' } };
  const c = cleanPublic(dirty);
  assert.equal(c.name, 'b서영/b');
  assert.deepEqual(Object.keys(c.state.on), ['a1']);
  assert.deepEqual(Object.keys(c.state.ov), ['a2']);
  assert.equal(c.state.ov.a2.q, 5);
  assert.equal(c.state.uc.length, 1);
  assert.equal(c.state.uc[0].t, 'img src=x');
  assert.deepEqual(c.state.uc[0].days, ['토']);
  assert.deepEqual(c.state.cu, []);
  assert.equal('secret' in c.state, false);
  assert.equal(cleanPublic({ name: '', state: {} }).name, '익명');
  assert.equal(cleanPublic({ name: 'a', state: [] }), null);
});

test('예전 앱(X-Notice 없음)으로 저장한 시간표도 공개 목록에 올라감', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2), notice: false }), env);
  assert.equal((await listOf(env)).length, 1);
});
test('POST /public/sync: 저장 칸 id 로 이미 저장된 시간표를 공개 목록에 올림 (같은 사람은 한 번만)', async () => {
  const states = fakeState(), env = mk({ STATE: states });
  const slot = (await crypto.subtle.digest('SHA-256', new TextEncoder().encode('timetable:0310손서영')));
  const id = [...new Uint8Array(slot)].map(b => b.toString(16).padStart(2, '0')).join('');
  await states.get(id).fetch('https://store/state', { method: 'PUT', body: JSON.stringify(DATA2) }); // 서버에만 있고 목록에는 없는 시간표
  assert.deepEqual(await listOf(env), []);
  const sync = ids => handle(new Request('https://x.workers.dev/public/sync', { method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify({ ids }) }), env);
  const r = await sync([id, 'f'.repeat(64), 'bad', 5]);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).added, 1);
  const list = await listOf(env);
  assert.equal(list.length, 1);
  assert.equal(list[0].n, 2);
  assert.match(list[0].name, /^익명 [0-9a-f]{4}$/); // 코드를 모르면 익명
  await handle(req('/state'), env); // 같은 코드로 앱에서 불러오면 같은 항목(중복 없음)이 코드 이름으로 바뀜
  assert.equal((await listOf(env)).length, 1);
  assert.equal((await listOf(env))[0].name, '0310손서영');
  await sync([id]); // 다시 sync 해도 코드 이름은 그대로
  assert.equal((await listOf(env))[0].name, '0310손서영');
  assert.equal((await sync('x')).status, 400);
});

// ---- 날짜별 계획·체크·알림 ----
const kst = (d, t) => Date.parse(`${d}T${t}:00+09:00`);
const PLAN = { v: 1, t: 5, on: { u1: true, u2: true, u3: true, 'uf-1': true, u4: false },
  cu: [{ id: 'u1', s: 'sci', d: '국어 강의', note: '', a: '10:00', b: '11:30', days: ['월', '수'] }, { id: 'u2', s: 'math', d: '수학 숙제', note: '오답 다시', a: '13:30', b: '16:00', days: ['월', '토'] },
    { id: 'u3', s: 'math', d: '수학학원', note: '', a: '17:00', b: '20:00', days: ['월'] }, { id: 'uf-1', s: 'my', d: '학교 자습', note: '', a: '09:00', b: '22:00', days: ['월'] }, { id: 'u4', s: 'eng', d: '영어 숙제', note: '', a: '20:00', b: '21:00', days: ['월'] }],
  pl: { t: 100, msg: '', off: { '2027-01-11': '쉬는 날' }, days: { u1: { '2027-01-04': '2강', '2027-01-06': '3강', '2027-01-18': '4강' } }, months: {}, extra: [{ id: 'ux-1', date: '2027-01-07', a: '10:00', b: '11:00', s: 'math', d: '수학 숙제', x: '월요일 밀린 것' }] }, dn: {} };

test('알림: 할 일 시작 시각과 저녁 확인만, 체크한 것·학원·테두리·안 담은 것은 뺌', () => {
  const r = reminders(PLAN, '2027-01-04');
  assert.deepEqual(r.map(x => [x.at, x.title]), [[kst('2027-01-04', '10:00'), '10:00 국어 강의'], [kst('2027-01-04', '13:30'), '13:30 수학 숙제'], [kst('2027-01-04', '22:50'), '오늘 체크 안 한 것 2개']]);
  assert.equal(r[0].body, '2강');
  const one = { ...PLAN, dn: { '2027-01-04|u1': 1 } };
  assert.deepEqual(reminders(one, '2027-01-04').map(x => x.title), ['13:30 수학 숙제', '오늘 체크 안 한 것 1개']);
  assert.deepEqual(reminders({ ...PLAN, dn: { '2027-01-04|u1': 1, '2027-01-04|u2': 1 } }, '2027-01-04'), []);
  assert.deepEqual(reminders(PLAN, '2027-01-11'), []); // 쉬는 날
  assert.deepEqual(reminders(PLAN, '2027-01-07').map(x => x.title), ['10:00 수학 숙제', '오늘 체크 안 한 것 1개']); // 보충
  assert.deepEqual(reminders(PLAN, '2026-12-28'), []); // 계획이 시작하기 전
  assert.deepEqual(reminders({ ...PLAN, pl: undefined }, '2027-01-04'), []); // 계획 없는 사람
});
test('알림: 토요일 저녁에는 월~토에 체크 안 한 것을 모두 셈', () => {
  assert.deepEqual(reminders(PLAN, '2027-01-09').map(x => [x.at, x.title]), [[kst('2027-01-09', '13:30'), '13:30 수학 숙제'], [kst('2027-01-09', '18:30'), '이번 주에 체크 안 한 것 5개']]);
});
test('알림: 다음 시각을 차례로 찾고 계획이 끝나면 멈춤', () => {
  let t = kst('2026-12-26', '12:00'); const got = [];
  while ((t = nextAt(PLAN, t))) got.push(new Date(t + 9 * 3600e3).toISOString().slice(5, 16));
  assert.deepEqual(got.slice(0, 4), ['01-04T10:00', '01-04T13:30', '01-04T22:50', '01-06T10:00']);
  assert.equal(got.at(-1), '01-18T22:50');
  assert.deepEqual(due(PLAN, kst('2027-01-04', '09:59'), kst('2027-01-04', '10:00')).map(x => x.body), ['2강']);
  assert.deepEqual(due(PLAN, kst('2027-01-04', '10:00'), kst('2027-01-04', '10:05')), []);
});
test('계획 지키기: 예전 계획이나 계획 없는 앱이 저장해도 새 계획과 체크가 남음', () => {
  const old = { ...PLAN, dn: { '2027-01-04|u1': 1 } }, { pl, dn, ...bare } = old;
  assert.deepEqual(keepPlan(old, bare), { ...bare, pl, dn });
  assert.equal(keepPlan(old, { ...old, pl: { ...pl, t: 50 }, dn: {} }).pl.t, 100);
  assert.deepEqual(keepPlan(old, { ...old, dn: {} }).dn, {}); // 체크를 푼 것은 그대로 저장
  assert.equal(keepPlan(old, { ...old, pl: { ...pl, t: 200 } }).pl.t, 200);
  assert.deepEqual(keepPlan(null, DATA), DATA);
  const { off, ...less } = pl;
  assert.deepEqual(keepPlan(old, { ...old, pl: less }).pl, pl); // 같은 t 면 서버 것을 지킴
});
test('공개 목록에는 계획만 나가고 체크 기록과 안내는 나가지 않음', () => {
  const c = cleanPublic({ state: { ...PLAN, dn: { '2027-01-04|u1': 1 }, pl: { ...PLAN.pl, msg: '밀린 것' } } }).state;
  assert.equal(c.pl.days.u1['2027-01-04'], '2강');
  assert.equal(c.pl.msg, '');
  assert.equal('dn' in c, false);
  assert.equal('pl' in cleanPublic({ state: DATA2 }).state, false);
});
test('푸시 암호화: RFC 8291 부록 A 의 예시와 같은 결과', async () => {
  const pub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'), pt = b => b64u(b);
  const jwk = { kty: 'EC', crv: 'P-256', x: pt(pub.slice(1, 33)), y: pt(pub.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' };
  const pair = { privateKey: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), publicKey: await crypto.subtle.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, true, []) };
  const out = await encrypt({ p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, 'When I grow up, I want to be a watermelon', { pair, salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('푸시 서명과 구독 확인: 서명이 맞고, 브라우저 회사의 푸시 서버가 아니면 거절', async () => {
  const k = await newKeys(), h = await vapid('https://fcm.googleapis.com/fcm/send/x', k), [, tok, pub] = h.match(/^vapid t=([^,]+), k=(.+)$/), [a, b, sig] = tok.split('.');
  assert.equal(pub, k.pub);
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('raw', unb64u(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']), unb64u(sig), new TextEncoder().encode(a + '.' + b)), true);
  assert.equal(JSON.parse(atob(b)).aud, 'https://fcm.googleapis.com');
  const keys = { p256dh: k.pub, auth: b64u(new Uint8Array(16)) };
  for (const e of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/x']) assert.equal(okSub({ endpoint: e, keys }), true, e);
  for (const e of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://evilpush.apple.com/x', 'https://push.apple.com.evil.example/x', 'x']) assert.equal(okSub({ endpoint: e, keys }), false, e);
  assert.equal(okSub({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'aa', auth: 'bb' } }), false);
  assert.equal((await handle(req('/push', { method: 'PUT', body: JSON.stringify({ endpoint: 'https://evil.example/x', keys }) }), mk())).status, 400);
  assert.equal((await handle(req('/push', { method: 'PUT', code: '', body: '{}' }), mk())).status, 401);
});
test('매주 할 일(every): 이름과 상관없이 기간 안에서 매주 알리고, 옮긴 것은 세지 않음', () => {
  const s = { on: { u1: true, u2: true }, cu: [{ id: 'u1', s: 'sci', d: 'PULSE DAY 1', note: '20문항', a: '13:50', b: '14:50', days: ['월', '토'] }, { id: 'u2', s: 'my', d: '휴식', a: '18:30', b: '22:00', days: ['월'] }],
    pl: { t: 1, every: ['u1'], from: '2026-12-28', to: '2027-01-09', extra: [] } };
  assert.deepEqual(reminders(s, '2026-12-28').map(x => [x.title, x.body.slice(0, 4)]), [['13:50 PULSE DAY 1', '20문항'], ['오늘 체크 안 한 것 1개', '한 것은']]);
  assert.deepEqual(reminders(s, '2026-12-26'), []); // 시작 전
  assert.deepEqual(reminders(s, '2027-01-11'), []); // 끝난 뒤
  assert.deepEqual(reminders(s, '2027-01-09').map(x => x.at), [kst('2027-01-09', '13:50'), kst('2027-01-09', '22:30')]); // 토요일도 매일과 같음
  const moved = { ...s, pl: { ...s.pl, extra: [{ id: 'ux-1', date: '2026-12-29', a: '10:00', b: '11:00', s: 'sci', d: 'PULSE DAY 1', x: '', of: '2026-12-28|u1' }] } };
  assert.deepEqual(reminders(moved, '2026-12-28'), []);
  assert.deepEqual(reminders(moved, '2026-12-29').map(x => x.title), ['10:00 PULSE DAY 1', '오늘 체크 안 한 것 1개']);
});
test('그날만 빼기(skip)와 특이사항(nt): 뺀 날은 알리지 않고, 특이사항은 공개되지 않고 예전 앱이 저장해도 남음', () => {
  const s = { on: { u1: true }, cu: [{ id: 'u1', s: 'soc', d: '임정환 숙제', note: '', a: '13:00', b: '13:40', days: ['월'] }], pl: { t: 1, every: ['u1'], from: '2026-12-27', to: '2027-02-28', skip: { '2026-12-28|u1': '수업 못 들음' } }, nt: { x: '목요일 빠짐', t: 5 } };
  assert.deepEqual(reminders(s, '2026-12-28'), []);
  assert.equal(reminders(s, '2027-01-04').length, 2);
  assert.equal('nt' in cleanPublic({ state: s }).state, false);
  const { nt, ...bare } = s;
  assert.deepEqual(keepPlan(s, bare).nt, nt);
});
