// 시간표 데이터를 보관하는 Durable Object (SQLite 저장소). 서버 하나에 한 개만 씀.
import { DurableObject } from 'cloudflare:workers';
import { keepPlan, due, nextAt } from './remind.js';
import { newKeys, send } from './push.js';

const MAX_SUBS = 10, LATE = 30 * 60e3; // 30분 넘게 늦은 알림은 보내지 않음

export class StateStore extends DurableObject {
  async fetch(req) {
    const st = this.ctx.storage, path = new URL(req.url).pathname;
    // 알림 받을 기기: 시간표(state)와 따로 둬서 불러오기나 공개 목록에 나가지 않음
    if (path === '/subs') {
      const s = await req.json(), rest = ((await st.get('subs')) || []).filter(x => x.endpoint !== s.endpoint), isNew = req.method === 'PUT';
      await st.put('subs', isNew ? [...rest, { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }].slice(-MAX_SUBS) : rest);
      await this.arm();
      if (isNew && s.hello) this.ctx.waitUntil(this.notify([{ title: '알림을 켰어요', body: '할 일 시작 시각과 저녁 체크 시간에 알려 줄게요.' }], s.endpoint));
      return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
    }
    if (req.method === 'GET') {
      const v = await this.ctx.storage.get('state');
      return v
        ? new Response(v, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })
        : new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    if (req.method === 'PUT') {
      const old = JSON.parse((await st.get('state')) || 'null'), text = JSON.stringify(keepPlan(old, JSON.parse(await req.text())));
      await st.put('state', text);
      await this.arm();
      const pl = JSON.parse(text).pl;
      if (pl && pl.msg && pl.t > ((old && old.pl && old.pl.t) || 0)) this.ctx.waitUntil(this.notify([{ title: pl.every && pl.every.length ? '못 한 것을 다른 날로 옮겼어요' : '다음 주 시간표를 조정했어요', body: String(pl.msg).slice(0, 200) }]));
      return new Response(text, { headers: { 'Content-Type': 'application/json' } }); // 실제로 저장된 내용
    }
    if (req.method === 'DELETE') {
      await st.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('', { status: 405 });
  }

  // 다음 알림 시각에 깨어나도록 맞춤. 이미 시각이 된 알림이 기다리는 중이면 그대로 둠
  async arm(after = Date.now()) {
    const st = this.ctx.storage, cur = await st.getAlarm();
    if (cur != null && cur <= Date.now()) return;
    const subs = await st.get('subs'), state = JSON.parse((await st.get('state')) || 'null');
    const t = subs && subs.length && state ? nextAt(state, after) : null;
    if (t) { await st.put('at', t); await st.setAlarm(t); } else if (cur != null) await st.deleteAlarm();
  }
  async alarm() {
    const st = this.ctx.storage, now = Date.now(), at = (await st.get('at')) || now, state = JSON.parse((await st.get('state')) || 'null');
    await this.arm(now); // 보내다 실패해도 다음 알림은 살아 있게 먼저 맞춤
    if (state) await this.notify(due(state, Math.max(at - 1, now - LATE), now));
  }
  async notify(list, only) {
    const subs = ((await this.ctx.storage.get('subs')) || []).filter(s => !only || s.endpoint === only);
    if (!list.length || !subs.length) return;
    const keys = await (await this.env.REGISTRY.get(this.env.REGISTRY.idFromName('main')).fetch('https://registry/vapid')).json();
    const gone = new Set();
    await Promise.all(subs.flatMap(s => list.map(async m => { try { if (!(await send(s, m, keys))) gone.add(s.endpoint); } catch { /* 다음 알림 때 다시 */ } })));
    if (gone.size) await this.ctx.storage.put('subs', ((await this.ctx.storage.get('subs')) || []).filter(s => !gone.has(s.endpoint)));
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
    // 알림 서명 열쇠: 처음 쓸 때 한 번 만들어 보관 (서버 안에서만 부름. 밖으로는 pub 만 나감)
    if (url.pathname === '/vapid') {
      let k = await st.get('vapid');
      if (!k) k = await this.ctx.blockConcurrencyWhile(async () => { let v = await st.get('vapid'); if (!v) { v = await newKeys(); await st.put('vapid', v); } return v; });
      return jsonRes(k);
    }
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
