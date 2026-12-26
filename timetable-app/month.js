// 월별 시간표: 시간표 앱과 모두의 시간표가 같이 씀.
// 수업마다 개강일(sd)부터 수업 요일(days)에 맞춰 날짜를 세고, 회차(n)만큼 채우면 종강으로 봄.
//  - 회차가 없는 수업(정규반 등)은 방학 끝(SEASON_END)까지 계속하는 것으로 그림
//  - 개강일이 없는 수업과 내 일정은 달력 첫 달부터 매주 있는 것으로 그림
//  - 수강계획(plan.js)이 있는 내 일정은 계획한 날짜에만, 그날 들을 강의와 함께 그림
// 쓰는 법: const cal = MonthCal(document.getElementById('month'), { label, cls, sub });  cal.draw(items)
(function () {
  const SEASON_END = '2027-02-28';
  const WD = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
  const HEAD = ['월', '화', '수', '목', '금', '토', '일'];
  const pad = n => String(n).padStart(2, '0');
  const key = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const okDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

  const css = `
.mcal-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mcal-bar button{font:inherit;font-size:13px;font-weight:600;cursor:pointer;border-radius:999px;padding:6px 14px;border:1.5px solid var(--line);background:transparent;color:var(--fg)}
.mcal-bar button:disabled{opacity:.35;cursor:default}
.mcal-bar b{font-size:16px;min-width:7.5em;text-align:center}
.mcal-bar .mcal-sum{font-size:12px;color:var(--muted);margin-left:auto}
.mcal{display:grid;grid-template-columns:repeat(7,minmax(96px,1fr));gap:4px;margin-top:8px}
.mcal .mh{font-weight:700;font-size:13px;text-align:center;background:var(--sunken);border-radius:6px;padding:4px 0}
.mcal .mh.we{color:var(--warn)}
.mcal .md{background:var(--surface);border:1px solid var(--line);border-radius:6px;min-height:64px;padding:4px;display:flex;flex-direction:column;gap:3px;min-width:0}
.mcal .md.out{background:transparent;border-style:dashed;opacity:.45}
.mcal .md.today{border-color:var(--math);box-shadow:inset 0 0 0 1px var(--math)}
.mcal .dn{font-size:11.5px;font-weight:700;color:var(--muted);font-variant-numeric:tabular-nums}
.mcal .md.we .dn{color:var(--warn)}
.mcal .mi{border-left:3px solid var(--h);background:color-mix(in oklab,var(--h) 10%,var(--surface));border-radius:4px;padding:2px 4px;font-size:10.5px;line-height:1.25;word-break:keep-all;overflow-wrap:anywhere}
.mcal .mi.w{border-left-style:dashed}
.mcal .mi.c{background:var(--surface);border-left-style:dotted}
.mcal .mi.cand{background:repeating-linear-gradient(-45deg,transparent 0 5px,color-mix(in oklab,var(--h) 25%,transparent) 5px 7px),var(--surface)}
.mcal .mi .t{font-weight:700;color:var(--h)}
.mcal .mi .tm,.mcal .mi .k{color:var(--muted);font-variant-numeric:tabular-nums}
.mcal .mi .k.b{color:var(--h);font-weight:700}
.mcal .mi .x{color:var(--fg)}
.mcal-plan{margin:8px 0 0;font-size:12.5px;line-height:1.45}
.mcal-plan b{color:var(--h);margin-right:4px}
.mcal-note{font-size:12px;color:var(--muted);margin:6px 0 0}
.mcal-fee{margin-top:10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:13px}
.mcal-fee .tot{font-size:15px;font-weight:700}
.mcal-fee .fr{display:flex;gap:8px;flex-wrap:wrap;align-items:baseline;border-top:1px solid var(--line);padding-top:6px}
.mcal-fee .fr .amt{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}
.mcal-fee .fr .how{font-size:11.5px;color:var(--muted)}
.mcal-fee .miss{color:var(--warn);font-weight:600}`;
  let styled = false;

  // 수업 하나의 실제 수업 날짜들: [{date:'2027-01-03', k:회차(없으면 0), n:전체 회차(없으면 0)}]
  function sessions(i, first) {
    const plan = Plan.of(i);
    if (plan) return Object.keys(plan.days).sort().map(date => ({ date, k: 0, n: 0, x: plan.days[date] }));
    const wd = new Set((i.days || []).map(d => WD[d]).filter(v => v != null));
    if (!wd.size) return [];
    const n = parseInt(i.n, 10) || 0;
    const start = !i.custom && okDate(i.sd) ? parse(i.sd) : new Date(first);
    const end = parse(SEASON_END);
    const out = [];
    for (let d = new Date(start), k = 0; d <= end || (n && k < n); d.setDate(d.getDate() + 1)) {
      if (!wd.has(d.getDay())) continue;
      k++;
      out.push({ date: key(d), k: i.custom ? 0 : k, n });
      if (n && k >= n) break;
      if (out.length > 400) break;
    }
    return out;
  }

  window.MonthCal = function (el, opt) {
    opt = opt || {};
    if (!styled) { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); styled = true; }
    let ym = null, items = [];
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-mv]');
      if (!b || b.disabled) return;
      const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + Number(b.dataset.mv), 1);
      ym = d.getFullYear() + '-' + pad(d.getMonth() + 1);
      paint();
    });

    function paint() {
      const real = items.filter(i => !i.custom);
      // 달력 범위: 가장 이른 개강 달 ~ 가장 늦은 종강 달 (적어도 이번 달~방학 끝)
      const today = new Date(), tkey = key(today);
      const starts = real.map(i => okDate(i.sd) ? i.sd : null).filter(Boolean).sort();
      const first = parse((starts[0] || tkey).slice(0, 8) + '01');
      const byDate = {}, all = new Map();
      let last = tkey > SEASON_END ? tkey : SEASON_END; // 방학이 지나도 이번 달은 보이게
      for (const i of items) {
        const ss = sessions(i, first).filter(s => !Plan.skipped(s.date, i.id));
        all.set(i, ss);
        for (const s of ss) (byDate[s.date] = byDate[s.date] || []).push({ i, s });
        if (ss.length && ss[ss.length - 1].date > last) last = ss[ss.length - 1].date;
        const pm = Plan.of(i) && Object.keys(Plan.of(i).months).sort().pop();
        if (pm && pm + '-01' > last) last = pm + '-01';
      }
      const months = [];
      for (let d = new Date(first); key(d).slice(0, 7) <= last.slice(0, 7); d.setMonth(d.getMonth() + 1)) months.push(key(d).slice(0, 7));
      if (!ym || !months.includes(ym)) ym = months.includes(tkey.slice(0, 7)) ? tkey.slice(0, 7) : months[0];
      const [y, m] = ym.split('-').map(Number);
      const mFirst = new Date(y, m - 1, 1), off = (mFirst.getDay() + 6) % 7; // 월요일 시작
      const total = Math.ceil((off + new Date(y, m, 0).getDate()) / 7) * 7, cells = [];
      for (let k = 0; k < total; k++) cells.push(new Date(y, m - 1, 1 - off + k));
      let cnt = 0, hrs = 0;
      const html = cells.map(d => {
        const k = key(d), inM = d.getMonth() === m - 1, list = (byDate[k] || []).slice().sort((p, q) => mins(p.i.a) - mins(q.i.a));
        if (inM) for (const { i } of list) if (!i.custom) { cnt++; hrs += (mins(i.b) - mins(i.a)) / 60; }
        const we = d.getDay() === 0 || d.getDay() === 6;
        return `<div class="md${inM ? '' : ' out'}${we ? ' we' : ''}${k === tkey ? ' today' : ''}"><span class="dn">${d.getDate()}</span>` +
          (inM ? list.map(({ i, s }) => {
            const tag = s.x ? `<span class="x">${esc(s.x)}</span>` : i.custom ? '' : s.n ? (s.k === 1 ? `<span class="k b">개강 1/${s.n}</span>` : s.k === s.n ? `<span class="k b">종강 ${s.k}/${s.n}</span>` : `<span class="k">${s.k}/${s.n}회</span>`)
              : (s.k === 1 && okDate(i.sd) ? '<span class="k b">개강</span>' : `<span class="k">${s.k}회차</span>`);
            return `<div class="mi s-${esc(i.s)} ${i.custom || i.st === 'ok' ? '' : esc(i.st)}${opt.cls ? ' ' + opt.cls(i) : ''}" title="${esc((opt.sub ? opt.sub(i) : i.d) + ' ' + i.a + '–' + i.b)}"><span class="tm">${i.a}</span> <span class="t">${esc(opt.label ? opt.label(i) : i.d)}</span><br>${tag}</div>`;
          }).join('') : '') + '</div>';
      }).join('');
      const pi = months.indexOf(ym);
      el.innerHTML = `<div class="mcal-bar"><button type="button" data-mv="-1"${pi <= 0 ? ' disabled' : ''} aria-label="이전 달">◀</button><b>${y}년 ${m}월</b><button type="button" data-mv="1"${pi >= months.length - 1 ? ' disabled' : ''} aria-label="다음 달">▶</button><span class="mcal-sum">이 달 수업 ${cnt}회 · ${Math.round(hrs * 10) / 10}시간</span></div>` +
        items.map(i => { const p = Plan.of(i), t = p && p.months[ym]; return t ? `<p class="mcal-plan s-${esc(i.s)}"><b>${esc(opt.label ? opt.label(i) : i.d)}</b>${esc(t)}</p>` : ''; }).join('') +
        `<div class="scroll"><div class="mcal">${HEAD.map((h, k) => `<div class="mh${k > 4 ? ' we' : ''}">${h}</div>`).join('')}${html}</div></div>` +
        (opt.footer ? opt.footer(ym, [...all].map(([i, ss]) => ({ i, first: ss.length ? ss[0].date : '', count: ss.filter(s => s.date.slice(0, 7) === ym).length }))) : '') +
        `<p class="mcal-note">개강일부터 수업 요일마다 회차를 세어 그렸어요. 회차가 정해지지 않은 수업은 ${SEASON_END.slice(5, 7) * 1}월 말까지 계속하는 것으로 보여요. 휴강·보강은 반영되지 않아요.</p>`;
    }

    return { draw(list) { items = (list || []).filter(i => i && i.a && i.b); paint(); } };
  };
  window.MonthCal.sessions = sessions;
})();
