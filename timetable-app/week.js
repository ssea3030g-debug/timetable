// 주간 시간표(1시간 간격 표): 시간표 앱과 모두의 시간표가 같이 씀.
//  - 일정은 실제 시작·끝 시간 위치에 그리고, 시간이 겹치면 옆으로 나눠 그림
//  - 세로 길이: 빈 시간은 짧게(1시간 BASE px) 두고, 글자가 다 안 들어가는 일정이 있는 시간만 늘림
//  - 테두리 일정(학교 자습 등): id 가 'uf-' 로 시작하는 내 일정. 그 시간대의 다른 일정을 바깥에서 감싸는 테두리로만 그림
// 쓰는 법: WeekCal(items).draw(el, (item, day, style) => '<button …>', click);
(function () {
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const BASE = 28; // 빈 1시간의 높이
  const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isFrame = i => !!i.custom && String(i.id).startsWith('uf-');
  const frameName = i => i.d + (i.note ? ' ' + i.note : '');

  const css = `
.wk{--rule:color-mix(in oklab,var(--line) 55%,transparent);display:grid;grid-template-columns:44px repeat(7,minmax(114px,1fr));min-width:max-content;background:var(--surface);border:1px solid var(--line);border-radius:14px}
.wk .day{background:none;border-radius:0;border-bottom:1px solid var(--line);padding:10px 0 9px;font-size:13.5px}
.wk .cnr{position:sticky;left:0;z-index:4;background:var(--surface);border-bottom:1px solid var(--line);border-radius:14px 0 0 0}
.wk .ax{position:sticky;left:0;z-index:4;background:var(--surface);border-radius:0 0 0 14px}
.wk .ax span{position:absolute;right:7px;transform:translateY(-50%);font-size:12.5px;font-weight:600;line-height:1;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}
.wk .ax span:first-child{transform:none}
.wk .ax small{font-size:9.5px;font-weight:400;margin-left:1px}
.wk .ax em{display:block;font-style:normal;font-size:9.5px;font-weight:600;color:var(--math);margin-bottom:3px}
.wk .col{position:relative;min-width:0;border-left:1px solid var(--rule)}
.wk .col i{position:absolute;left:0;right:0;height:1px;background:var(--rule);pointer-events:none}
.wk .col[data-day]{cursor:pointer}
.wk .chip{position:absolute;z-index:1;overflow:hidden;box-sizing:border-box;gap:1px;padding:4px 5px 4px 12px;border:1px solid color-mix(in oklab,var(--h) 22%,var(--surface));border-radius:9px;background:color-mix(in oklab,var(--h) 11%,var(--surface));transition:border-color .12s}
.wk button.chip:hover{border-color:var(--h)}
.wk .chip::before{content:'';position:absolute;left:4px;top:6px;bottom:6px;width:3px;border-radius:2px;background:var(--h)}
.wk .chip.w,.wk .chip.c{border-color:color-mix(in oklab,var(--h) 60%,var(--surface))}
.wk .chip.w{border-style:dashed}
.wk .chip.c{border-style:dotted;background:var(--surface)}
.wk .chip.cand{background:repeating-linear-gradient(-45deg,transparent 0 5px,color-mix(in oklab,var(--h) 20%,transparent) 5px 7px),var(--surface)}
.wk .chip.clash{border:1.5px solid var(--warn)}
.wk .chip>*{flex:none;word-break:keep-all}
.wk .chip .tm{font-size:10px;line-height:1.3;letter-spacing:-.01em}
.wk .chip .t{font-size:12.5px;letter-spacing:-.02em;color:color-mix(in oklab,var(--h) 82%,var(--fg))}
.wk .chip .t small{font-size:10px;font-weight:500;color:var(--muted);white-space:nowrap}
.wk .chip .d{font-size:10.5px;line-height:1.35;color:color-mix(in oklab,var(--fg) 78%,var(--surface))}
.wk .chip .ft{margin-top:auto;padding-top:4px;display:flex;flex-direction:column}
.wk .chip .ft .st{font-size:10px;line-height:1.4}
.wk .frame{position:absolute;left:2px;right:2px;box-sizing:border-box;border:1.5px solid color-mix(in oklab,var(--h) 70%,var(--surface));border-radius:12px;background:color-mix(in oklab,var(--h) 6%,transparent);pointer-events:none}
.wk .flab{position:absolute;top:-9px;left:50%;transform:translateX(-50%);z-index:2;max-width:calc(100% - 12px);font:inherit;font-size:10px;font-weight:600;line-height:17px;height:17px;letter-spacing:-.01em;color:var(--surface);background:color-mix(in oklab,var(--h) 85%,var(--fg));border:0;border-radius:999px;padding:0 8px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;pointer-events:auto}
button.flab{cursor:pointer}`;
  let styled = false;

  // 하루치 일정을 겹치는 것끼리 묶어 옆으로 나눌 자리(lane)를 정함
  function lanes(list) {
    const out = list.map(i => ({ i, a: mins(i.a), b: mins(i.b) })).sort((x, y) => x.a - y.a || y.b - x.b);
    let group = [], end = -1;
    const close = () => { const n = Math.max(0, ...group.map(x => x.lane + 1)); group.forEach(x => { x.n = n; }); group = []; };
    for (const x of out) {
      if (x.a >= end) close();
      const used = new Set(group.filter(y => y.b > x.a).map(y => y.lane));
      x.lane = 0; while (used.has(x.lane)) x.lane++;
      end = group.length ? Math.max(end, x.b) : x.b;
      group.push(x);
    }
    close();
    return out;
  }

  // 윈터스쿨(ws)은 하루 종일이라 주간 표에서 뺌
  function WeekCal(items) {
    const all = items.filter(i => !i.ws);
    const h0 = Math.floor(Math.min(540, ...all.map(i => mins(i.a))) / 60), h1 = Math.ceil(Math.max(1320, ...all.map(i => mins(i.b))) / 60);
    const days = DAYS.map(d => {
      const on = all.filter(i => i.days.includes(d));
      return { d, chips: lanes(on.filter(i => !isFrame(i))), frames: on.filter(isFrame).map(i => ({ i, a: mins(i.a), b: mins(i.b) })) };
    });
    const hours = Array.from({ length: h1 - h0 }, (_, k) => {
      const h = h0 + k;
      return { h, t: h % 12 || 12, ap: k === 0 || h === 12 ? (h < 12 ? '오전' : '오후') : '' };
    });
    // 분 → 세로 위치. need(일정) 은 그 일정의 글자가 다 들어가는 높이.
    // 짧은 일정부터 보면서 모자란 만큼 그 시간대를 고르게 늘림
    function scale(need, base) {
      const want = [[h0 * 60, h0 * 60 + 60, 42]]; // 첫 시간은 '오전' 글자 자리까지
      days.forEach(o => {
        o.chips.forEach(x => want.push([x.a, x.b, need(x.i, x) + 2]));
        o.frames.forEach(f => { // 테두리 이름표 자리
          want.push([h0 * 60, f.a, 10]);
          want.push([f.a, Math.min(f.b, ...o.chips.filter(x => x.a >= f.a).map(x => x.a)), 11]);
        });
      });
      const cuts = [...new Set([...hours.map(o => o.h * 60), h1 * 60, ...want.flatMap(w => [w[0], w[1]])])].sort((a, b) => a - b);
      const len = cuts.slice(1).map((c, k) => (c - cuts[k]) / 60 * base);
      want.sort((p, q) => (p[1] - p[0]) - (q[1] - q[0])).forEach(([a, b, px]) => {
        const seg = len.map((_, k) => k).filter(k => cuts[k] >= a && cuts[k + 1] <= b), lack = px - seg.reduce((t, k) => t + len[k], 0);
        if (lack > 0) seg.forEach(k => { len[k] += lack * (cuts[k + 1] - cuts[k]) / (b - a); });
      });
      const at = [0]; len.forEach((v, k) => at.push(at[k] + v));
      const y = m => { let k = 0; while (k < len.length - 1 && m > cuts[k + 1]) k++; return at[k] + (m - cuts[k]) / (cuts[k + 1] - cuts[k]) * len[k]; };
      y.H = at[at.length - 1];
      return y;
    }

    // chip(일정, 요일, 위치 style) → html. click 이면 빈 칸을 눌러 일정을 적을 수 있게 표시를 남김
    function draw(el, chip, click) {
      if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }
      const tag = click ? 'button' : 'span';
      el.innerHTML = '<div class="cnr"></div>' + DAYS.map((d, k) => `<div class="day${k > 4 ? ' we' : ''}">${d}</div>`).join('') +
        `<div class="ax">${hours.map(o => `<span>${o.ap ? `<em>${o.ap}</em>` : ''}${o.t}<small>시</small></span>`).join('')}</div>` +
        days.map(o => `<div class="col"${click ? ` data-day="${o.d}"` : ''}>` + hours.slice(1).map(() => '<i></i>').join('') +
          o.frames.map(f => `<div class="frame s-${esc(f.i.s)}"><${tag} class="flab"${click ? ` type="button" data-cu="${esc(f.i.id)}"` : ''} title="${esc(frameName(f.i))} ${f.i.a}–${f.i.b}">${esc(frameName(f.i))}</${tag}></div>`).join('') +
          o.chips.map(x => chip(x.i, o.d, `left:calc(6px + (100% - 10px)*${x.lane / x.n});width:calc((100% - 10px)/${x.n} - 2px)`)).join('') +
          '</div>').join('');
      const cols = [...el.querySelectorAll('.col')], ax = el.querySelector('.ax'), sp = [...ax.children];
      const put = (e, y, a, b) => { e.style.top = y(a) + 1 + 'px'; e.style.height = y(b) - y(a) - 2 + 'px'; };
      const layout = () => {
        const els = new Map();
        cols.forEach((c, k) => { const q = c.querySelectorAll('.chip'); days[k].chips.forEach((x, n) => { q[n].style.height = 'auto'; els.set(x, q[n]); }); });
        const h = new Map([...els].map(([x, e]) => [x, e.offsetHeight])), y = scale((_, x) => h.get(x), BASE);
        els.forEach((e, x) => put(e, y, x.a, x.b));
        ax.style.height = y.H + 'px';
        sp.forEach((e, k) => { e.style.top = y(hours[k].h * 60) + (k ? 0 : 5) + 'px'; });
        cols.forEach((c, k) => {
          c.style.height = y.H + 'px';
          c.querySelectorAll('i').forEach((e, n) => { e.style.top = y(hours[n + 1].h * 60) + 'px'; });
          c.querySelectorAll('.frame').forEach((e, n) => { const f = days[k].frames[n]; e.style.top = y(f.a) + 'px'; e.style.height = y(f.b) - y(f.a) + 'px'; });
        });
        el.wkHour = clientY => { const t = clientY - ax.getBoundingClientRect().top; return hours.filter(o => y(o.h * 60) <= t).pop()?.h ?? h0; };
      };
      layout();
      // 화면 폭이나 글꼴이 바뀌면 글자 줄 수가 달라지므로 다시 맞춤
      if (el.wkRO) el.wkRO.disconnect();
      let w = el.offsetWidth;
      el.wkRO = new ResizeObserver(() => { if (el.offsetWidth !== w) { w = el.offsetWidth; layout(); } });
      el.wkRO.observe(el);
      if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (cols[0].isConnected) layout(); });
    }
    return { days, hours, h0, h1, scale, draw };
  }
  WeekCal.isFrame = isFrame;
  WeekCal.frameName = frameName;
  window.WeekCal = WeekCal;
})();
