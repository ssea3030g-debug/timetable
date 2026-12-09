// 시간표 데이터를 보관하는 Durable Object (SQLite 저장소). 서버 하나에 한 개만 씀.
import { DurableObject } from 'cloudflare:workers';

export class StateStore extends DurableObject {
  async fetch(req) {
    if (req.method === 'GET') {
      const v = await this.ctx.storage.get('state');
      return v
        ? new Response(v, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })
        : new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    if (req.method === 'PUT') {
      await this.ctx.storage.put('state', await req.text());
      return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
    }
    if (req.method === 'DELETE') {
      await this.ctx.storage.deleteAll();
      return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('', { status: 405 });
  }
}

// '모두의 시간표'에 공개하기로 한 사람들의 시간표를 모아 두는 Durable Object. 서버 하나에 한 개만 씀.
// m:<id> 는 목록용 짧은 정보, p:<id> 는 시간표 본문. 공개를 끄면 둘 다 지워짐.
export const MAX_ENTRIES = 2000;

export class Registry extends DurableObject {
  async fetch(req) {
    const url = new URL(req.url);
    const st = this.ctx.storage;
    // 공개 id 만드는 방식이 바뀌어(코드 → 저장 칸 id) 예전 항목을 한 번만 비움. 배포 직후 POST /public/sync 로 저장된 시간표가 모두 다시 올라감
    if ((await st.get('gen')) !== 3) {
      const all = await st.list({ prefix: 'm:' });
      const keys = [...all.keys()].flatMap(k => [k, 'p:' + k.slice(2)]);
      for (let i = 0; i < keys.length; i += 100) await st.delete(keys.slice(i, i + 100));
      await st.put('gen', 3);
    }
    const jsonRes = (body, status) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    if (url.pathname === '/list' && req.method === 'GET') {
      const m = await st.list({ prefix: 'm:' });
      return jsonRes([...m.values()].map(v => JSON.parse(v)).sort((a, b) => b.t - a.t));
    }
    if (url.pathname === '/get' && req.method === 'GET') {
      const v = await st.get('p:' + url.searchParams.get('id'));
      return v ? jsonRes(v) : jsonRes({}, 404);
    }
    if (url.pathname === '/put' && req.method === 'PUT') {
      const { id, meta, data } = await req.json();
      if (!(await st.get('m:' + id))) {
        const keys = await st.list({ prefix: 'm:', limit: MAX_ENTRIES + 1 });
        if (keys.size >= MAX_ENTRIES) return jsonRes({ error: 'full' }, 507);
      }
      await st.put('m:' + id, JSON.stringify(meta));
      await st.put('p:' + id, data);
      return jsonRes({ ok: true });
    }
    if (url.pathname === '/del' && req.method === 'DELETE') {
      const id = url.searchParams.get('id');
      await st.delete(['m:' + id, 'p:' + id]);
      return jsonRes({ ok: true });
    }
    return new Response('', { status: 405 });
  }
}
