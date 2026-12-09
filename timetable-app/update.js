// 새 버전 받기: 시간표 앱과 모두의 시간표가 같이 씀.
// 설치한 앱은 백그라운드에 오래 남아 있어서, 다시 열어도 예전 화면이 그대로 남기 쉬움.
// 그래서 화면이 다시 보일 때(그리고 열려 있는 동안 5분마다) version.json 을 확인해서,
// 배포된 버전이 지금 화면과 다르면 서비스 워커를 새로 받고 화면을 다시 불러옴.
// 무언가 적는 중(입력칸에 커서, 창이 열림)이면 바로 다시 불러오지 않고 위에 "업데이트" 띠를 보여 줌.
// BUILD 값은 배포할 때 GitHub Actions 가 커밋 번호로 바꿔 넣음 (.github/workflows/timetable.yml).
(function () {
  var me = document.currentScript;
  var BUILD = me.getAttribute('data-build') || '';
  var root = new URL('.', me.src); // timetable-app/ 주소
  var swUrl = me.getAttribute('data-sw');
  var stamped = BUILD && BUILD.indexOf('__') !== 0; // 배포본이 아니면(직접 연 파일) 버전 확인 안 함
  var reg = null, checking = false, last = 0;

  if ('serviceWorker' in navigator && location.protocol === 'https:' && swUrl) {
    navigator.serviceWorker.register(swUrl, { updateViaCache: 'none' }).then(function (r) { reg = r; }).catch(function () {});
  }

  function busy() {
    var a = document.activeElement;
    return !!document.querySelector('.modal') || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'search');
  }
  function bar() {
    if (document.getElementById('upd-bar')) return;
    var b = document.createElement('button');
    b.id = 'upd-bar'; b.type = 'button';
    b.textContent = '새 버전이 나왔어요 · 눌러서 업데이트';
    b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 8px);z-index:9999;font:inherit;font-size:13px;font-weight:600;padding:10px 18px;border-radius:999px;border:0;background:#0b1a38;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer';
    b.onclick = reload;
    document.body.appendChild(b);
  }
  function reload() {
    var p = reg ? reg.update().catch(function () {}) : Promise.resolve();
    p.then(function () { location.reload(); });
  }
  function check(force) {
    if (!stamped || checking || !navigator.onLine) return;
    if (!force && Date.now() - last < 30000) return;
    checking = true; last = Date.now();
    fetch(new URL('version.json', root).href + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (v) {
        if (!v || !v.build || v.build === BUILD) return;
        // 같은 새 버전으로 이미 한 번 다시 불러왔는데도 그대로면(배포가 아직 퍼지는 중) 띠만 보여 줌 → 무한 새로고침 방지
        var key = 'upd-tried-' + v.build, tried = false;
        try { tried = sessionStorage.getItem(key) === '1'; sessionStorage.setItem(key, '1'); } catch (e) {}
        if (tried || busy()) bar(); else reload();
      })
      .catch(function () {})
      .then(function () { checking = false; });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(true); });
  window.addEventListener('pageshow', function (e) { if (e.persisted) check(true); });
  window.addEventListener('online', function () { check(true); });
  setInterval(function () { if (!document.hidden) check(false); }, 5 * 60 * 1000);
  check(true);
})();
