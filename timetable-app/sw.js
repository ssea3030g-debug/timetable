// 시간표 앱 서비스 워커: 오프라인에서도 열리도록 기본 파일을 저장해 둠 (글꼴은 인터넷이 있을 때만 불러옴)
// 배포할 때 __BUILD__ 가 커밋 번호로 바뀌어서, 배포마다 서비스 워커와 저장본이 새것으로 바뀜.
const CACHE = 'timetable-__BUILD__';
const FILES = ['./', './index.html', './courses.js', './plan.js', './month.js', './week.js', './update.js', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-192.png', './icon-maskable-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  // 브라우저 HTTP 캐시를 건너뛰고 서버에서 새로 받아 저장
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k.startsWith('timetable-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 서버가 보낸 할 일 알림 (server/src/push.js)
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch (_) { /* 내용이 없으면 기본 문구 */ }
  e.waitUntil(self.registration.showNotification(m.title || '시간표', { body: m.body || '', icon: './icon-192.png', tag: m.title || 'timetable' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const app = new URL('./', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(ws => { const w = ws.find(x => x.url.split(/[?#]/)[0].replace(/index\.html$/, '') === app); return w ? w.focus() : self.clients.openWindow(app); }));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/view/')) return; // 모두의 시간표는 자기 서비스 워커가 맡음
  if (url.pathname.endsWith('/version.json')) return; // 버전 확인은 항상 서버에서
  // 항상 서버에 새 버전이 있는지 먼저 물어보고(no-cache), 인터넷이 안 되면 저장본 사용
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
