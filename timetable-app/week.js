// 주간 시간표(1시간 간격 표): 시간표 앱과 모두의 시간표가 같이 씀.
//  - 일정은 실제 시작·끝 시간 위치에 그리고, 시간이 겹치면 옆으로 나눠 그림
//  - 테두리 일정(학교 자습 등): id 가 'uf-' 로 시작하는 내 일정. 그 시간대의 다른 일정을 바깥에서 감싸는 테두리로만 그림
// 쓰는 법: const wk = WeekCal(items);  el.innerHTML = wk.html((item, day, style) => '<button …>', click);
(function () {
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const PX = 82; // 1시간 높이 (40분 일정에 시간 한 줄 + 제목 두 줄이 들어가는 크기)
  const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isFrame = i => !!i.custom && String(i.id).startsWith('uf-');
  const frameName = i => i.d + (i.note ? ' ' + i.note : '');

  const css = `
.wk{display:grid;grid-template-columns:42px repeat(7,minmax(112px,1fr));gap:4px}
.wk .ax{position:sticky;left:0;z-index:4;background:var(--bg)}
.wk .ax span{position:absolute;right:4px;font-size:11.5px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap}
.wk .ax small{display:block;font-weight:400;font-size:9.5px;color:var(--muted);text-align:right;margin-bottom:2px}
.wk .col{position:relative;background:repeating-linear-gradient(var(--line) 0 1px,transparent 1px ${PX}px),var(--surface);border:1px solid var(--line);border-top:0;border-radius:0 0 6px 6px;min-width:0}
.wk .col[data-day]{cursor:pointer}
.wk .chip{position:absolute;z-index:1;overflow:hidden;box-sizing:border-box;padding:2px 5px;gap:0}
.wk .chip.clash{box-shadow:0 0 0 2px var(--warn)}
.wk .chip>*{flex:none}
.wk .frame{position:absolute;left:0;right:0;z-index:2;box-sizing:border-box;border:2.5px solid var(--h);border-radius:8px;pointer-events:none}
.wk .flab{position:absolute;top:-8px;left:7px;max-width:calc(100% - 14px);font:inherit;font-size:10px;font-weight:700;line-height:14px;height:15px;color:var(--h);background:var(--surface);border:0;border-radius:4px;padding:0 4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;pointer-events:auto}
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
      return { h, t: (h % 12 || 12) + '시', ap: k === 0 || h === 12 ? (h < 12 ? '오전' : '오후') : '' };
    });
    // chip(일정, 요일, 위치 style) → html. click 이면 빈 칸을 눌러 일정을 적을 수 있게 표시를 남김
    function html(chip, click) {
      if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }
      const y = m => (m - h0 * 60) / 60 * PX, H = (h1 - h0) * PX, tag = click ? 'button' : 'span';
      return '<div></div>' + DAYS.map((d, k) => `<div class="day${k > 4 ? ' we' : ''}">${d}</div>`).join('') +
        `<div class="ax" style="height:${H}px">${hours.map(o => `<span style="top:${y(o.h * 60) + 3}px">${o.ap ? `<small>${o.ap}</small>` : ''}${o.t}</span>`).join('')}</div>` +
        days.map(o => `<div class="col" style="height:${H}px"${click ? ` data-day="${o.d}" data-h0="${h0}"` : ''}>` +
          o.chips.map(x => chip(x.i, o.d, `top:${y(x.a) + 1}px;height:${y(x.b) - y(x.a) - 2}px;left:calc(5px + (100% - 10px)*${x.lane / x.n});width:calc((100% - 10px)/${x.n})`)).join('') +
          o.frames.map(f => `<div class="frame s-${esc(f.i.s)}" style="top:${y(f.a)}px;height:${y(f.b) - y(f.a)}px"><${tag} class="flab"${click ? ` type="button" data-cu="${esc(f.i.id)}"` : ''} title="${esc(frameName(f.i))} ${f.i.a}–${f.i.b}">${esc(frameName(f.i))}</${tag}></div>`).join('') +
          '</div>').join('');
    }
    return { days, hours, h0, h1, html };
  }
  WeekCal.PX = PX;
  WeekCal.isFrame = isFrame;
  WeekCal.frameName = frameName;
  window.WeekCal = WeekCal;
})();
