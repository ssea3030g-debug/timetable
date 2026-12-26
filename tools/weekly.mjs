// 계획 조정 도구: 저장된 시간표에서 최근 7일에 체크 안 한 것을 보고, 고친 계획(pl)을 안전하게 저장함.
//   CODE=<내 코드> node tools/weekly.mjs show [YYYY-MM-DD]     그날까지 7일의 체크 현황과 그 뒤 8일 일정 (날짜를 안 쓰면 오늘)
//   CODE=<내 코드> node tools/weekly.mjs pl > pl.json          지금 계획 내려받기
//   CODE=<내 코드> node tools/weekly.mjs save pl.json          계획만 바꿔 저장 (다른 일정·체크는 손대지 않음)
// 코드는 비밀번호와 같으니 이 저장소에 적지 말 것.
import fs from 'node:fs';
import '../timetable-app/plan.js';
const { Plan } = globalThis;
const URL_ = process.env.SERVER || 'https://timetable-server.ssea3030g.workers.dev';
const [cmd, arg] = process.argv.slice(2);
const H = { Origin: 'https://ssea3030g-debug.github.io', 'X-App-Key': encodeURIComponent((process.env.CODE || '').normalize('NFC').trim()), 'X-Notice': '2', 'Content-Type': 'application/json' };
const get = async () => { const r = await fetch(URL_ + '/state', { headers: H }); if (!r.ok) throw new Error('불러오기 실패 ' + r.status); return r.json(); };
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const shift = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const mins = t => t.slice(0, 2) * 60 + +t.slice(3);
// 내 일정 + 담은 학원 수업(강좌 목록·직접 추가한 것). 보충 일정이 수업과 겹치지 않는지도 봐야 함
const COURSES = new Function(fs.readFileSync(new URL('../timetable-app/courses.js', import.meta.url), 'utf8') + ';return ITEMS')();
const itemsOf = s => s.cu.map(c => ({ ...c, custom: 1 })).concat([...COURSES, ...(s.uc || [])].filter(c => c.a && c.b && !c.ws).map(c => ({ id: c.id, s: c.s, d: `${c.t || c.ac || ''} ${c.d}`, a: c.a, b: c.b, days: c.days, sd: c.sd, note: '' }))).filter(c => s.on[c.id]);

// 그날 실제로 자리를 차지하는 것: 매주 일정 + 계획 + 보충 (테두리 일정은 빼고)
export function busy(items, pl, date) {
  const wd = Plan.wd(date), fixed = items.filter(i => !Plan.skipped(date, i.id, pl) && !i.id.startsWith('uf-') && i.days.includes(wd) && !(i.sd > date) || (pl.days[i.id] || {})[date]);
  return fixed.map(i => ({ id: i.id, a: i.a, b: i.b, d: i.d, x: (pl.days[i.id] || {})[date] || pl.off[date] || i.note || '' }))
    .concat(pl.extra.filter(x => x.date === date)).sort((p, q) => p.a.localeCompare(q.a));
}
export function clashes(items, pl) {
  const dates = [...new Set(pl.extra.map(x => x.date))], out = [];
  for (const d of dates) { const l = busy(items, pl, d); l.forEach((p, k) => l.slice(k + 1).forEach(q => { if ((p.id.startsWith('ux-') || q.id.startsWith('ux-')) && mins(p.a) < mins(q.b) && mins(q.a) < mins(p.b)) out.push(`${d} ${p.a}–${p.b} ${p.d} ↔ ${q.a}–${q.b} ${q.d}`); })); }
  return out;
}

if (cmd) {
  const s = await get(), pl = Plan.clean(s.pl), items = itemsOf(s), dn = s.dn || {};
  if (!pl) throw new Error('이 시간표에는 날짜별 계획이 없어요.');
  if (cmd === 'pl') console.log(JSON.stringify(pl, null, 1));
  else if (cmd === 'show') {
    if (s.nt && s.nt.x) console.log(`특이사항 (${pl.nt >= s.nt.t ? '이미 반영함' : '새로 씀, 아직 반영 안 함'}, 적은 때 ${new Date(s.nt.t + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')}, nt=${s.nt.t}):\n<<<\n${s.nt.x}\n>>>\n`);
    const day = arg || today, wk = [6, 5, 4, 3, 2, 1, 0].map(n => shift(day, -n));
    for (const d of wk) for (const t of Plan.todo(items, d, pl)) console.log(dn[d + '|' + t.id] ? '했음  ' : t.mv ? '옮김  ' : '안 함 ', d, Plan.wd(d), t.a + '–' + t.b, t.id, t.d, '|', t.x);
    console.log('\n앞으로 8일');
    for (const d of [0, 1, 2, 3, 4, 5, 6, 7].map(n => shift(day, n))) { const no = Object.entries(pl.skip).filter(([k]) => k.startsWith(d)).map(([k, v]) => `${(items.find(i => i.id === k.slice(11)) || {}).d} 뺌(${v})`); console.log(d, Plan.wd(d), [pl.off[d], ...no].filter(Boolean).join(', ')); for (const t of busy(items, pl, d)) console.log('   ', t.a + '–' + t.b, t.id, t.d, '|', t.x); }
  } else if (cmd === 'save') {
    const next = Plan.clean(JSON.parse(fs.readFileSync(arg, 'utf8')));
    if (!next || !Object.keys(next.days).length && !next.every.length) throw new Error('계획이 비어 있어요.');
    const ids = new Set(s.cu.map(c => c.id)), bad = Object.keys(next.days).filter(k => !ids.has(k)).concat(Object.keys(next.skip).map(k => k.slice(11)).filter(k => !s.on[k]));
    if (bad.length) throw new Error('없는 일정 id: ' + bad);
    const past = d => d < today, keep = o => JSON.stringify(Object.entries(o).filter(([d]) => past(d)).sort());
    for (const k in pl.days) if (keep(pl.days[k]) !== keep(next.days[k] || {})) throw new Error('지난 날짜의 계획이 바뀌었어요: ' + k);
    const c = clashes(items, next);
    if (c.length) throw new Error('겹쳐요\n' + c.join('\n'));
    const again = await get();
    if (JSON.stringify(again) !== JSON.stringify(s)) throw new Error('그 사이에 시간표가 바뀌었어요. 다시 해 주세요.');
    fs.writeFileSync(arg + '.backup-' + Date.now() + '.json', JSON.stringify(s));
    // t 를 1만 올림: 아직 저장하지 못한 체크가 있는 휴대폰이 나중에 저장해도 그 체크가 이김 (새 계획은 서버가 지켜 줌)
    const out = { ...s, t: (s.t || 0) + 1, pl: { ...next, t: Date.now() } };
    const r = await fetch(URL_ + '/state', { method: 'PUT', headers: H, body: JSON.stringify(out) });
    if (!r.ok) throw new Error('저장 실패 ' + r.status);
    console.log('저장 확인', JSON.stringify(await get()) === JSON.stringify(out));
  } else throw new Error('show, pl, save 중 하나를 쓰세요.');
}
