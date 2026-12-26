// 웹 푸시 보내기: 내용 암호화(RFC 8291 aes128gcm)와 서버 서명(RFC 8292 VAPID)을 WebCrypto 로 직접 함
const enc = new TextEncoder();
export const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { out.set(x, p); p += x.length; } return out; };
const EC = { name: 'ECDH', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', namedCurve: 'P-256' };

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

// fixed 는 시험용(정해진 열쇠·salt)
export async function encrypt(keys, text, fixed) {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth);
  const pair = fixed ? fixed.pair : await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const salt = fixed ? fixed.salt : crypto.getRandomValues(new Uint8Array(16));
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, EC, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const cek = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cek, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, body);
}

// 서버 서명용 열쇠 한 쌍 (한 번 만들어 Registry 에 보관)
export async function newKeys() {
  const p = await crypto.subtle.generateKey(SIG, true, ['sign', 'verify']);
  return { pub: b64u(await crypto.subtle.exportKey('raw', p.publicKey)), jwk: await crypto.subtle.exportKey('jwk', p.privateKey) };
}
export async function vapid(endpoint, keys, now = Date.now()) {
  const part = o => b64u(enc.encode(JSON.stringify(o)));
  const head = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://ssea3030g-debug.github.io/timetable/' });
  const k = await crypto.subtle.importKey('jwk', keys.jwk, SIG, false, ['sign']);
  return `vapid t=${head}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(head)))}, k=${keys.pub}`;
}

// 브라우저 회사의 푸시 서버로만 보냄 (아무 주소로나 요청을 보내게 하지 못하게)
export function okSub(s, extraHost) {
  try {
    const u = new URL(s.endpoint), h = u.hostname;
    const known = h === 'fcm.googleapis.com' || /\.(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(h);
    return ((u.protocol === 'https:' && !u.port && known) || (!!extraHost && u.host === extraHost)) && s.endpoint.length < 1000 && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length === 16;
  } catch { return false; }
}
// 보낸 결과: true 면 구독이 살아 있음, false 면 사라진 구독이라 지워야 함
export async function send(sub, msg, keys) {
  const r = await fetch(sub.endpoint, { method: 'POST', headers: { Authorization: await vapid(sub.endpoint, keys), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' }, body: await encrypt(sub.keys, JSON.stringify(msg)) });
  return r.status !== 404 && r.status !== 410;
}
