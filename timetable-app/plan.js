// 날짜별 계획(인강·숙제)과 '오늘 할 일'. 시간표 앱, 모두의 시간표, 서버(알림)가 같이 씀.
// 계획은 코드로 저장된 시간표 데이터의 pl 에 들어 있음:
//   { t: 고친 시각, msg: 이번 조정 안내, off: {날짜: 쉬는 이유}, days: {일정 id: {날짜: 할 내용}}, months: {일정 id: {'2027-03': 그 달 한 줄}},
//     every: [매주 할 일로 체크할 일정 id](days 에 그날 글이 있으면 메모 대신 보여 줌), from·to: 할 일을 보여 줄 첫날과 끝날(없으면 days 의 첫날~끝날),
//     extra: [{id:'ux-…', date, a, b, s, d, x, of}] 그날 한 번만 있는 보충 일정. of 는 원래 못 한 할 일 '날짜|일정 id' }
//   skip: {'날짜|일정 id': 이유} 그날만 빼는 일정(학원 수업도 됨), nt: 마지막으로 반영한 특이사항(nt.t)의 시각도 pl 에 있음
// 특이사항은 nt: {x: 적은 글, t: 적은 시각}. 조정할 때(tools/weekly.mjs) 읽음. 했는지 체크는 dn: {'날짜|일정 id': 1}. 계획이 없는 시간표에서는 아무것도 바뀌지 않음.
(function () {
  const pad = n => String(n).padStart(2, '0');
  const key = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const wd = date => DAYS[(parse(date).getDay() + 6) % 7];
  const monday = d => add(d, -((d.getDay() + 6) % 7));
  const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  let PL = null;

  // 저장된 값에서 아는 것만 남김 (엉뚱한 값·긴 글 막기)
  function clean(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const str = (x, n) => String(x == null ? '' : x).replace(/[\u0000-\u001f]/g, '').slice(0, n);
    const map = (o, re, n, max) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, x]) => re.test(k) && typeof x === 'string' && x).slice(0, max).map(([k, x]) => [k, str(x, n)]));
    const byId = (o, f) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => /^[\w-]{1,24}$/.test(k) && k !== '__proto__').slice(0, 40).map(([k, x]) => [k, f(x)]));
    const D = /^\d{4}-\d\d-\d\d$/, T = /^\d\d:\d\d$/;
    return {
      t: Number.isFinite(v.t) ? v.t : 0, nt: Number.isFinite(v.nt) ? v.nt : 0, msg: str(v.msg, 200), off: map(v.off, D, 40, 60), skip: map(v.skip, /^\d{4}-\d\d-\d\d\|[\w-]{1,24}$/, 60, 200),
      days: byId(v.days, x => map(x, D, 120, 400)), months: byId(v.months, x => map(x, /^\d{4}-\d\d$/, 120, 24)),
      every: (Array.isArray(v.every) ? v.every : []).filter(k => typeof k === 'string' && /^[\w-]{1,24}$/.test(k)).slice(0, 60), from: D.test(v.from) ? v.from : '', to: D.test(v.to) ? v.to : '',
      extra: (Array.isArray(v.extra) ? v.extra : []).filter(x => x && /^ux-[\w-]{1,20}$/.test(x.id) && D.test(x.date) && T.test(x.a) && T.test(x.b) && x.a < x.b).slice(0, 200)
        .map(x => ({ id: x.id, date: x.date, a: x.a, b: x.b, s: str(x.s, 8), d: str(x.d, 30), x: str(x.x, 120), of: /^\d{4}-\d\d-\d\d\|[\w-]{1,24}$/.test(x.of) ? x.of : '' }))
    };
  }

  const of = i => !i || !i.custom ? null : i.plan || (PL && has(PL.days, i.id) ? { days: PL.days[i.id], off: PL.off, months: (has(PL.months, i.id) && PL.months[i.id]) || {} } : null);
  // 내 일정 목록에 보충 일정을 더함
  const items = list => !PL ? list : list.concat(PL.extra.map(x => ({ id: x.id, custom: 1, extra: 1, s: x.s, t: '', d: x.d, note: '', ac: '', k: '내 일정', n: '', st: 'c', a: x.a, b: x.b, days: [wd(x.date)], plan: { days: { [x.date]: x.x }, off: {}, months: {} } })));

  const skipped = (date, id, pl = PL) => !!pl && has(pl.skip, date + '|' + id);

  // 계획의 첫날과 끝날
  function span(pl) {
    const ks = Object.values(pl.days).flatMap(o => Object.keys(o)).concat(pl.extra.map(x => x.date)).sort();
    const a = pl.from || ks[0], b = pl.to || ks[ks.length - 1];
    return a && b ? [a, b] : null;
  }
  // 그날 할 일: 계획에 적힌 것 + 매주 할 일(every) + 이름에 숙제·복습·자습이 들어간 매주 일정 (계획 기간 안에서, 쉬는 날은 빼고). 다른 날로 옮긴 것은 mv 에 옮긴 날짜
  function todo(list, date, pl) {
    pl = pl || PL;
    const sp = pl && span(pl);
    if (!sp || date < sp[0] || date > sp[1]) return [];
    const day = wd(date), out = pl.extra.filter(x => x.date === date).map(x => ({ id: x.id, a: x.a, b: x.b, s: x.s, d: x.d, x: x.x }));
    for (const i of list) {
      if (!i.custom || i.extra || String(i.id).startsWith('uf-') || skipped(date, i.id, pl)) continue;
      const x = has(pl.days, i.id) ? pl.days[i.id][date] : i.days.includes(day) && !pl.off[date] && (pl.every.includes(i.id) || /숙제|복습|자습/.test(i.d)) ? i.note || ' ' : '';
      if (x) out.push({ id: i.id, a: i.a, b: i.b, s: i.s, d: i.d, x: x.trim() });
    }
    for (const t of out) { const m = pl.extra.find(x => x.of === date + '|' + t.id); if (m) t.mv = m.date; }
    return out.sort((p, q) => (p.a < q.a ? -1 : p.a > q.a ? 1 : 0));
  }
  const weekOf = date => { const m = monday(parse(date)); return DAYS.map((_, k) => key(add(m, k))); };

  // 이번 주(월~일)에 들을 강의가 있으면 이번 주, 없으면 다음에 강의가 있는 주를 골라 계획 있는 일정을 요일별로 나눔.
  // 계획이 다 끝났으면 일정을 그대로 돌려줌
  function week(list, now) {
    list = items(list);
    const mon = monday(now || new Date());
    // 매주 할 일이 있는 시간표는 늘 이번 주를 보여 줌
    const next = PL && PL.every.length ? key(mon) : list.flatMap(i => of(i) ? Object.keys(of(i).days) : []).filter(k => k >= key(mon)).sort()[0];
    if (!next) return { items: list.filter(i => !i.extra), label: '', dates: {} };
    const m = monday(parse(next)), dates = Object.fromEntries(DAYS.map((d, k) => [d, key(add(m, k))]));
    const md = d => d.getMonth() + 1 + '/' + d.getDate();
    return {
      items: list.flatMap(i => {
        const p = of(i);
        if (!p) { const days = i.days.filter(d => !skipped(dates[d], i.id)); return days.length === i.days.length ? [i] : days.length ? [{ ...i, days }] : []; }
        return DAYS.filter(d => !skipped(dates[d], i.id) && (p.days[dates[d]] || (!i.extra && i.days.includes(d))))
          .map(d => ({ ...i, days: [d], note: (PL.every.includes(i.id) && p.days[dates[d]]) || [p.days[dates[d]] || p.off[dates[d]], i.note].filter(Boolean).join(' · ') }));
      }),
      dates, label: PL && PL.every.length ? '' : `${key(m) === key(mon) ? '이번 주' : '다음 강의 주'} (${md(m)}~${md(add(m, 6))}) 인강`
    };
  }
  globalThis.Plan = { set: v => { PL = clean(v); }, get: () => PL, clean, of, items, week, todo, skipped, span, weekOf, wd, key };
})();
