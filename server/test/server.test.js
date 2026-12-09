import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, cleanPublic } from '../src/handler.js';

// 가짜 Durable Object: 이름(코드 해시)마다 메모리 칸을 따로 가짐
function fakeState() {
  const slots = {};
  return {
    idFromName: name => name,
    idFromString: id => id,
    get: id => ({
      fetch: async (_u, init) => {
        if (init.method === 'PUT') { slots[id] = init.body; return new Response('{"ok":true}'); }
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
test('공개 본문에는 이름(코드) 말고 후보·내 일정이 들어가지 않고 학원 수업은 들어감', async () => {
  const env = mk();
  await handle(req('/state', { method: 'PUT', body: JSON.stringify(DATA2) }), env);
  const id = (await listOf(env))[0].id;
  const one = await (await handle(pubReq('/public/' + id), env)).json();
  assert.equal(one.state.uc[0].d, '수능 영어');
  assert.deepEqual(one.state.cu, []);
  assert.equal('cd' in one.state, false);
  assert.equal(JSON.stringify(one).includes('자습 메모'), false);
  assert.equal('u1' in one.state.on, false);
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
