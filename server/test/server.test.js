import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, cleanPublic } from '../src/handler.js';

// 가짜 Durable Object: 이름(코드 해시)마다 메모리 칸을 따로 가짐
function fakeState() {
  const slots = {};
  return {
    idFromName: name => name,
    get: id => ({
      fetch: async (_u, init) => {
        if (init.method === 'PUT') { slots[id] = init.body; return new Response('{"ok":true}'); }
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
const req = (path, { method = 'GET', code = '0310손서영', origin = ORIGIN, body } = {}) =>
  new Request('https://x.workers.dev' + path, { method, body, headers: { Origin: origin, 'X-App-Key': encodeURIComponent(code), 'Content-Type': 'application/json' } });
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

const PUB = { name: '서영', state: { v: 1, on: { a1: true, x1: true }, ov: { a1: { st: 'ok', closed: false } }, uc: [{ id: 'x1', s: 'eng', t: '김쌤', d: '수능 영어', ac: '우리학원', k: '정규반', n: '10', sd: '2027-01-02', a: '14:00', b: '17:00', days: ['토'] }], cu: [{ id: 'u1', s: 'my', d: '자습', note: '', a: '10:00', b: '12:00', days: ['월'] }] } };
const pubReq = (path, o = {}) => new Request('https://x.workers.dev' + path, { method: o.method || 'GET', body: o.body, headers: { Origin: ORIGIN, ...(o.code === null ? {} : { 'X-App-Key': encodeURIComponent(o.code || '0310손서영') }), 'Content-Type': 'application/json' } });

test('공개 목록·보기는 코드 없이 열리고, 공개하기는 코드가 필요함', async () => {
  const env = mk();
  assert.deepEqual(await (await handle(pubReq('/public', { code: null }), env)).json(), { items: [] });
  assert.equal((await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB), code: 'ab' }), env)).status, 401);
  assert.equal((await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB), code: null }), env)).status, 401);
});
test('공개하면 목록에 나오고, 같은 코드로 다시 올리면 한 줄만 갱신됨', async () => {
  const env = mk();
  const r = await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB) }), env);
  assert.equal(r.status, 200);
  const id = (await r.json()).id;
  assert.match(id, /^[0-9a-f]{16}$/);
  await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify({ ...PUB, name: '서영2' }) }), env);
  const list = (await (await handle(pubReq('/public', { code: null }), env)).json()).items;
  assert.equal(list.length, 1);
  assert.equal(list[0].name, '서영2');
  assert.equal(list[0].n, 2);
  const one = await (await handle(pubReq('/public/' + id, { code: null }), env)).json();
  assert.equal(one.state.uc[0].d, '수능 영어');
  assert.equal(one.state.cu[0].d, '자습');
});
test('공개 칸 이름에서 코드를 알아낼 수 없고, 다른 코드는 다른 칸', async () => {
  const env = mk();
  const a = await (await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB) }), env)).json();
  const b = await (await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB), code: '1111김철수' }), env)).json();
  assert.notEqual(a.id, b.id);
  assert.equal(JSON.stringify(a).includes('0310'), false);
});
test('공개를 내리면 목록에서 사라지고 본문도 404', async () => {
  const env = mk();
  const id = (await (await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB) }), env)).json()).id;
  assert.equal((await handle(pubReq('/public', { method: 'DELETE' }), env)).status, 200);
  assert.deepEqual((await (await handle(pubReq('/public', { code: null }), env)).json()).items, []);
  assert.equal((await handle(pubReq('/public/' + id, { code: null }), env)).status, 404);
  assert.equal((await handle(pubReq('/public/zzzz', { code: null }), env)).status, 404);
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
test('이름이 없거나 너무 크거나 목록이 가득 차면 거절', async () => {
  const env = mk();
  assert.equal((await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify({ name: 'x', state: [] }) }), env)).status, 400);
  assert.equal((await handle(pubReq('/public', { method: 'PUT', body: 'x'.repeat(200001) }), env)).status, 413);
  const full = mk({ REGISTRY: fakeRegistry(1) });
  assert.equal((await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB), code: '1111김철수' }), full)).status, 200);
  assert.equal((await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify(PUB), code: '2222이영희' }), full)).status, 507);
});

test('공개 이름을 안 정하면 칸마다 다른 익명 이름으로 보임', async () => {
  const env = mk();
  await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify({ name: '', state: PUB.state }) }), env);
  await handle(pubReq('/public', { method: 'PUT', body: JSON.stringify({ name: '  ', state: PUB.state }), code: '1111김철수' }), env);
  const names = (await (await handle(pubReq('/public', { code: null }), env)).json()).items.map(i => i.name);
  assert.equal(names.length, 2);
  assert.ok(names.every(n => /^익명 [0-9a-f]{4}$/.test(n)));
  assert.notEqual(names[0], names[1]);
});
