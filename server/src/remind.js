// 알림 시각과 내용 정하기. 시각은 모두 한국 시간(UTC+9)
import '../../timetable-app/plan.js';
const { Plan } = globalThis;
const H9 = 9 * 3600e3, DAY = 864e5;
export const kstDate = ms => new Date(ms + H9).toISOString().slice(0, 10);
const at = (date, hm) => Date.parse(`${date}T${hm}:00Z`) - H9;
const DAY_CHECK = '22:50', WEEK_CHECK = '18:30', DAILY_CHECK = '22:30'; // 조정하기 전에 물어봄: 토요일 저녁 조정은 18:30, 매일 밤 11시 조정(every)은 22:30

// 저장할 때 더 새로운 계획을 남김: 계획을 모르는 예전 앱이나 아직 새 계획을 못 받은 기기가 저장해도 조정한 계획이 지워지지 않게
export function keepPlan(old, data) {
  const o = old && Plan.clean(old.pl), n = data && Plan.clean(data.pl);
  // 앱은 계획을 고치지 않으므로 t 가 더 큰 것(조정 도구가 저장한 것)만 받음. 새 항목을 모르는 예전 앱이 같은 t 로 보내도 안 지워짐
  const out = o && (!n || n.t <= o.t) ? { ...data, pl: old.pl } : data;
  // 체크나 특이사항을 모르는 예전 앱이 저장해도 남김
  return o ? { ...out, ...(old.dn && !out.dn ? { dn: old.dn } : {}), ...(old.nt && !out.nt ? { nt: old.nt } : {}) } : out;
}

const parts = s => ({ pl: Plan.clean(s && s.pl), dn: (s && s.dn) || {}, items: ((s && Array.isArray(s.cu) && s.cu) || []).filter(c => c && Array.isArray(c.days) && typeof c.d === 'string' && /^\d\d:\d\d$/.test(c.a) && (!s.on || s.on[c.id])).map(c => ({ ...c, custom: 1 })) });

// 그날의 알림들 [{at, title, body}]. 이미 체크한 일은 뺌
export function reminders(state, date) {
  const { pl, dn, items } = parts(state);
  if (!pl) return [];
  const left = d => Plan.todo(items, d, pl).filter(t => !t.mv && !dn[d + '|' + t.id]);
  const out = left(date).map(t => ({ at: at(date, t.a), title: `${t.a} ${t.d}`, body: t.x }));
  if (Plan.wd(date) === '토' && !pl.every.length) { // 매주 할 일이 있는 시간표는 매일 조정하므로 토요일도 다른 날과 같음
    const n = Plan.weekOf(date).slice(0, 6).reduce((s, d) => s + left(d).length, 0);
    if (n) out.push({ at: at(date, WEEK_CHECK), title: `이번 주에 체크 안 한 것 ${n}개`, body: '한 것은 지금 체크해 주세요. 남은 것은 오늘 저녁에 다음 주 시간표로 옮겨요.' });
  } else {
    const n = left(date).length;
    if (n) out.push({ at: at(date, pl.every.length ? DAILY_CHECK : DAY_CHECK), title: `오늘 체크 안 한 것 ${n}개`, body: pl.every.length ? '한 것은 지금 체크해 주세요. 남은 것은 밤 11시에 다른 날로 옮겨요.' : '한 것이 있으면 체크해 주세요.' });
  }
  return out.sort((p, q) => p.at - q.at);
}
export const due = (state, from, to) => [...new Set([kstDate(from), kstDate(to)])].flatMap(d => reminders(state, d)).filter(r => r.at > from && r.at <= to);
export function nextAt(state, now) {
  const { pl } = parts(state), sp = pl && Plan.span(pl);
  if (!sp) return null;
  for (let t = Math.max(now, at(sp[0], '00:00')); kstDate(t) <= sp[1]; t += DAY) {
    const r = reminders(state, kstDate(t)).find(x => x.at > now);
    if (r) return r.at;
  }
  return null;
}
