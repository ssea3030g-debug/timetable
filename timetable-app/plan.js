// 인강 수강계획: 내 일정(id)마다 날짜별로 들을 강의. 시간표 앱과 모두의 시간표가 같이 씀.
//  - 월별 시간표(month.js)는 날짜마다 그날 들을 강의를, 주간 시간표는 그 주의 요일마다 들을 강의를 보여 줌
//  - 날짜를 정하지 않은 달(개학 뒤)은 months 에 한 줄로 적어 달력 위에 보여 줌
(function () {
  const pad = n => String(n).padStart(2, '0');
  const key = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const range = (a, b, f) => Array.from({ length: b - a + 1 }, (_, k) => f(a + k));

  // 겨울방학 평일(1/4~2/26, 설 연휴 2/8~9 는 쉼)에 texts 를 하루에 하나씩 차례로 놓음. on 은 놓을 요일(1 월 ~ 5 금)
  const OFF = { '2027-02-08': '설 연휴, 쉬는 날', '2027-02-09': '설 연휴, 쉬는 날' };
  function winter(texts, on = [1, 2, 3, 4, 5]) {
    const out = {}, end = parse('2027-02-26');
    for (let d = parse('2027-01-04'), k = 0; d <= end; d.setDate(d.getDate() + 1)) {
      if (on.includes(d.getDay()) && !OFF[key(d)] && k < texts.length) out[key(d)] = texts[k++];
    }
    return out;
  }

  // 윤혜정의 개념의 나비효과 입문 편: 문학 1~30강, 독서(비문학) 31~45강 (강의 이름은 EBSi 강좌 목록)
  const KOR = ['Nice to meet you, 시!', '이미지 1', '이미지 2', '시어의 의미', '대비', '비유', '상징', '운율과 반복', '구성', '선물 같은 <보기>', '표현상의 특징 1', '표현상의 특징 2', '표현상의 특징 3', '고전 시가 1', '고전 시가 2',
    'Nice to meet you, 소설!', '소설의 감상론', '소설의 인물 1', '소설의 인물 2', '소설의 갈등', '소설의 구성', '소설의 배경', '소설의 소재', '소설의 시점', '소설의 문체', '소설의 주제', '소설의 변신', '고전 소설 1', '고전 소설 2', '고전 소설 3',
    'Nice to meet you, 독서!', '계획된 각본 속 핵심 정보', '접속어와 지시어', '정보의 의미 관계', '사실적 읽기', '추론적 읽기', '비판적 읽기', '지문 패턴 1', '지문 패턴 2', '지문 패턴 3', '지문 패턴 4', '지문 패턴 5', '문제 패턴 1', '문제 패턴 2', '문제 패턴 3'];
  const kor = n => `${n}강 ${KOR[n - 1]}`;
  // 1강은 이미 들음. 월·수·금 2강씩, 마지막 이틀은 1강씩 (화·목 오전은 학원 가기 전 수학 숙제)
  const korNo = [...range(1, 21, n => [2 * n, 2 * n + 1]), [44], [45]];
  // 숙제는 그날 들은 강의와 같은 번호의 워크북 단원. 금요일은 시간이 달라 일정이 따로라 요일로 나눔
  const korHw = winter(korNo.map(x => `워크북 ${x.join('·')}강 풀고 채점, 틀린 개념 다시`), [1, 3, 5]);
  const only = (days, f) => Object.fromEntries(Object.entries(days).filter(([k]) => f(parse(k).getDay())));

  // 션티: 하루에 [강의, 그날 숙제]. 키세이브는 OT 기준 18강 안팎(인트로, 어휘 5, 구문 5, 듣기 2, 독해 5)에 3등급 정복 테스트 2회
  const part = n => n < 2 ? '인트로' : n < 7 ? '어휘' : n < 12 ? '구문' : n < 14 ? '듣기' : '독해';
  const SAVE = { 인트로: '강의 내용 복습', 어휘: '예문 해석 쓰기, +/−와 P/S 표시', 구문: '예문 해석 쓰기, 틀린 문장 다시',
    듣기: '문제 채점, 틀린 문제 다시 듣기', 독해: '문제 채점, 오답 이유 쓰기' };
  const eng = [
    ...range(1, 10, n => [`키스타트 ${n}강`, `${n}강 10문장 해석 쓰기, 조사까지 확인`]),
    ...range(1, 18, n => [`키세이브 ${n}강 (${part(n)})`, `${n}강 ${SAVE[part(n)]}`]),
    ...range(1, 2, n => [`3등급 정복 테스트 ${n}회 풀기`, `테스트 ${n}회 오답, 틀린 유형 다시`]),
    ['키스타트 1~50번 문장 다시', '키스타트 51~100번 문장 다시'], ['키세이브 어휘 다시', '키세이브 구문 다시'], ['키세이브 듣기 다시', '키세이브 독해 오답 다시'],
    ...range(1, 5, n => [`ABPS VOCA ${n}강`, `${n}강 단어 10개 외우기, 교재 테스트지`])];
  // 단어: 프리퀀시 1,990개를 1/4부터 쉬는 날에도 40개씩. 평일 칸에 그날 번호를, 쉬는 날 앞에는 쉬는 동안 외울 번호까지 적음
  function words(days) {
    const first = parse('2027-01-04'), no = k => Math.round((parse(k) - first) / 864e5) * 40, keys = Object.keys(days).sort(), out = {};
    const span = (a, b) => `${a + 1}~${Math.min(b, 1990)}`;
    keys.forEach((k, n) => {
      const a = no(k), next = keys[n + 1] ? no(keys[n + 1]) : a + 40;
      out[k] = days[k] + ', 단어 ' + (a >= 1990 ? '틀린 것 다시' : span(a, a + 40) + (next > a + 40 && a + 40 < 1990 ? ` (${next - a === 120 ? '주말' : '쉬는 날'} ${span(a + 40, next)})` : ''));
    });
    return out;
  }

  const PLANS = {
    umy2ljojg5kh: { days: winter(korNo.map(x => x.map(kor).join(', ')), [1, 3, 5]), off: OFF, months: {
      '2027-01': '시·소설 2~25강, 들은 날 같은 번호 워크북', '2027-02': '소설·비문학 26~45강, 들은 날 같은 번호 워크북' } },
    umy2lj0m8pyd: { days: winter(eng.map(x => x[0])), off: OFF, months: {
      '2027-01': '키스타트 10강 → 키세이브 1~10강, 프리퀀시 단어 매일 40개',
      '2027-02': '키세이브 11~18강 → 3등급 정복 테스트 2회 → 복습 → ABPS VOCA 1~5강, 프리퀀시 단어 매일 40개 (2/22에 1회독 끝)',
      '2027-03': 'ABPS VOCA 나머지 (주 3강)', '2027-04': '초에 ABPS VOCA 끝내기, 중간고사, 프리퀀시 2회독',
      '2027-05': '키스키마 21강 (주 3강, 6월까지)', '2027-06': '키스키마 마무리',
      '2027-07': '여름방학에 키솔루션 22강 시작', '2027-08': '키솔루션 마무리', '2027-09': '키센스 출시 (중하순 예정)',
      '2027-10': '키센스 15~20강 시작', '2027-11': '키센스 마무리 (중순까지)' } },
    uhwyoonmw27: { days: only(korHw, w => w !== 5), off: OFF, months: {} },
    uhwyoonfri27: { days: only(korHw, w => w === 5), off: OFF, months: {} },
    uhwkiss27win: { days: words(winter(eng.map(x => x[1]))), off: OFF, months: {} }
  };
  const of = i => i && i.custom && Object.prototype.hasOwnProperty.call(PLANS, i.id) ? PLANS[i.id] : null;

  // 이번 주(월~일)에 들을 강의가 있으면 이번 주, 없으면 다음에 강의가 있는 주를 골라 계획 있는 일정을 요일별로 나눔.
  // 계획이 다 끝났으면 일정을 그대로 돌려줌
  function week(items, now) {
    const monday = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7);
    const mon = monday(now || new Date());
    const next = items.flatMap(i => of(i) ? Object.keys(of(i).days) : []).filter(k => k >= key(mon)).sort()[0];
    if (!next) return { items, label: '' };
    const m = monday(parse(next)), dates = DAYS.map((_, k) => new Date(m.getFullYear(), m.getMonth(), m.getDate() + k));
    const md = d => d.getMonth() + 1 + '/' + d.getDate();
    return {
      items: items.flatMap(i => {
        const p = of(i);
        if (!p) return [i];
        return i.days.map(d => { const k = key(dates[DAYS.indexOf(d)]); return { ...i, days: [d], note: [p.days[k] || p.off[k], i.note].filter(Boolean).join(' · ') }; });
      }),
      label: `${key(m) === key(mon) ? '이번 주' : '다음 강의 주'} (${md(dates[0])}~${md(dates[6])}) 인강`
    };
  }
  window.Plan = { of, week };
})();
