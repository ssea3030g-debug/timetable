// 주간 시간표(1시간 간격 표): 시간표 앱과 모두의 시간표가 같이 씀.
//  - 일정은 실제 시작·끝 시간 위치에 그리고, 시간이 겹치면 옆으로 나눠 그림
//  - 테두리 일정(학교 자습 등): id 가 'uf-' 로 시작하는 내 일정. 그 시간대의 다른 일정을 바깥에서 감싸는 테두리로만 그림
// 쓰는 법: const wk = WeekCal(items);  el.innerHTML = wk.html((item, day, style, small) => '<button …>', click);
(function () {
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const PX = 82; // 1시간 높이 (40분 일정에 시간 한 줄 + 제목 두 줄이 들어가는 크기)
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
.wk .col{position:relative;min-width:0;border-left:1px solid var(--rule);background:repeating-linear-gradient(transparent 0 ${PX - 1}px,var(--rule) ${PX - 1}px ${PX}px)}
.wk .col[data-day]{cursor:pointer}
.wk .chip{position:absolute;z-index:1;overflow:hidden;box-sizing:border-box;gap:1px;padding:5px 5px 5px 12px;border:1px solid color-mix(in oklab,var(--h) 22%,var(--surface));border-radius:9px;background:color-mix(in oklab,var(--h) 11%,var(--surface));transition:border-color .12s}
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
.wk .chip.sm{padding-top:3px;padding-bottom:2px}
.wk .chip.sm .d{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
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
    // chip(일정, 요일, 위치 style, 50분 미만인지) → html. click 이면 빈 칸을 눌러 일정을 적을 수 있게 표시를 남김
    function html(chip, click) {
      if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }
      const y = m => (m - h0 * 60) / 60 * PX, H = (h1 - h0) * PX, tag = click ? 'button' : 'span';
      return '<div class="cnr"></div>' + DAYS.map((d, k) => `<div class="day${k > 4 ? ' we' : ''}">${d}</div>`).join('') +
        `<div class="ax" style="height:${H}px">${hours.map(o => `<span style="top:${y(o.h * 60) + (o.h === h0 ? 5 : 0)}px">${o.ap ? `<em>${o.ap}</em>` : ''}${o.t}<small>시</small></span>`).join('')}</div>` +
        days.map(o => `<div class="col" style="height:${H}px"${click ? ` data-day="${o.d}" data-h0="${h0}"` : ''}>` +
          o.frames.map(f => `<div class="frame s-${esc(f.i.s)}" style="top:${y(f.a)}px;height:${y(f.b) - y(f.a)}px"><${tag} class="flab"${click ? ` type="button" data-cu="${esc(f.i.id)}"` : ''} title="${esc(frameName(f.i))} ${f.i.a}–${f.i.b}">${esc(frameName(f.i))}</${tag}></div>`).join('') +
          o.chips.map(x => chip(x.i, o.d, `top:${y(x.a) + 1}px;height:${y(x.b) - y(x.a) - 2}px;left:calc(6px + (100% - 10px)*${x.lane / x.n});width:calc((100% - 10px)/${x.n} - 2px)`, x.b - x.a < 50)).join('') +
          '</div>').join('');
    }
    return { days, hours, h0, h1, html };
  }
  WeekCal.PX = PX;
  WeekCal.isFrame = isFrame;
  WeekCal.frameName = frameName;
  window.WeekCal = WeekCal;
})();
