import { fileURLToPath } from 'node:url';
// 웹 화면과 API를 한 서버에서 낸다. 외부 패키지 없이 Node 기본 기능만 쓴다.
//   node server/index.mjs        → http://localhost:8787
// 지키는 것: 키는 서버에만 · 주소/좌표/공급사 응답은 로그·파일에 남기지 않음 · 안내는 메모리에만.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import '../shared/core.js';
import { searchPlaces, transitRoutes } from './kakao.mjs';
import { liveApi } from './live-api.mjs';
import { alertApi, runAlerts } from './alert.mjs';
import { musicApi, musicMemory } from './music.mjs';
import { fileStore } from './file-store.mjs';

try { process.loadEnvFile?.(new URL('../.env', import.meta.url)); } catch { /* .env 가 없으면 가상 경로로 동작 */ }

const C = globalThis.TransitCore;
const PORT = Number(process.env.PORT || 8787);
const KAKAO = process.env.KAKAO_REST_API_KEY || '';
const hub = new C.DeviceHub();
const music = musicMemory();   // K10 펫 가사 화면용 "지금 노래". 메모리에만 둔다.
const root = new URL('../', import.meta.url);
// 알림 저장소: DATA_DIR(기본 ./data) 안의 파일. 호스팅어 같은 서버에서는 도커 볼륨으로 남긴다.
const DATA_DIR = process.env.DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url));
const store = await fileStore(DATA_DIR.replace(/\/?$/, '/') + 'alerts.json');
// 1분마다 「지금 출발」 텔레그램 알림을 살핀다(텔레그램 값과 암호가 없으면 아무것도 하지 않는다).
setInterval(() => { runAlerts(process.env, store, Date.now()).catch(() => {}); }, 60_000).unref();

async function page() {
  const [html, core] = await Promise.all([readFile(new URL('web/app.html', root), 'utf8'), readFile(new URL('shared/core.js', root), 'utf8')]);
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>'
    + html.replace('/*__CORE__*/', () => core) + '</body></html>';
}

const HEAD = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>';
// 실시간 도착 화면(04단계). web/live.html 에 shared/live.js 를 끼워 넣어 낸다.
async function livePage() {
  const [html, live] = await Promise.all([readFile(new URL('web/live.html', root), 'utf8'), readFile(new URL('shared/live.js', root), 'utf8')]);
  return HEAD + html.replace('/*__LIVE__*/', () => live) + '</body></html>';
}

const STATIC = { '/icon.svg': 'image/svg+xml', '/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/favicon.ico': 'image/png', '/manifest.webmanifest': 'application/manifest+json' };
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
async function readJson(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 8000) throw new Error('too_large'); }
  return s ? JSON.parse(s) : {};
}
// 녹음 파일처럼 글자가 아닌 것을 통째로 읽는다. max 바이트를 넘으면 끊는다.
async function readBytes(req, max) {
  const parts = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error('too_large'); parts.push(c); }
  return new Uint8Array(Buffer.concat(parts));
}
// 키링(보드)은 JSON 대신 "이름=값" 줄로 받는다. 보드 쪽에 JSON 도구를 설치하지 않아도 된다.
const asText = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname, now = Date.now();
  const session = String(req.headers['x-session'] || '').slice(0, 64);
  const txt = url.searchParams.get('fmt') === 'txt';
  try {
    // LIVE_HOME=1 이면 첫 주소(/)에서 실시간 도착 화면을 낸다(서버에 올렸을 때).
    if (req.method === 'GET' && p === '/') return send(res, 200, process.env.LIVE_HOME === '1' ? await livePage() : await page(), 'text/html; charset=utf-8');
    // 로고·앱 아이콘 같은 정해진 파일만 낸다(web/static).
    if (req.method === 'GET' && STATIC[p]) { res.writeHead(200, { 'content-type': STATIC[p], 'cache-control': 'public, max-age=3600' }); return res.end(await readFile(new URL('web/static' + p, root))); }
    if (req.method === 'GET' && p === '/live') return send(res, 200, await livePage(), 'text/html; charset=utf-8');
    if (p.startsWith('/api/live/alert')) {
      let body = null;
      if (req.method === 'PUT') { try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad_json' }); } }
      const r = await alertApi(req.method, p, body, process.env, store, String(req.headers['x-live-pass'] || ''));
      return send(res, r.status, r.body);
    }
    if (req.method === 'GET' && p.startsWith('/api/live/')) {
      const r = await liveApi(url, process.env, now, String(req.headers['x-live-pass'] || ''));
      return send(res, r.status, r.body);
    }
    // K10 펫(재간이)의 가사 화면: 지금 노래 알리기·받기, 녹음으로 노래 맞히기
    if (p.startsWith('/api/pet/')) {
      let body = null;
      if (req.method === 'POST' && p === '/api/pet/recognize') { try { body = await readBytes(req, 3_000_000); } catch { return send(res, 413, { error: 'too_large' }); } }
      else if (req.method === 'POST') { try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad_json' }); } }
      const r = await musicApi(req.method, p, url.searchParams, body, process.env, String(req.headers['x-live-pass'] || ''), music, now);
      return send(res, r.status, r.body);
    }
    if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, mode: KAKAO ? 'kakao' : 'mock' });

    if (req.method === 'GET' && p === '/api/places') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
      if (q.length < 2) return send(res, 200, { places: [] });
      if (!KAKAO) return send(res, 200, { places: null, mode: 'mock' });   // 화면이 내장 가상 장소를 쓴다
      return send(res, 200, { places: await searchPlaces(q, KAKAO), mode: 'kakao' });
    }

    if (req.method === 'POST' && p === '/api/trips/plan') {
      const body = await readJson(req);
      const bad = C.validatePlan(body, now);
      if (bad) return send(res, 400, { error: bad });
      const targetMs = C.parseKst(body.target), bufferMin = Number(body.bufferMin);
      let routes, mode = 'mock';
      if (KAKAO) { routes = (await transitRoutes(body.start, body.end, KAKAO)).routes; mode = 'kakao'; }
      else routes = C.mockRoutes(body.start, body.end);
      const ranked = C.rankRoutes(routes, { nowMs: now, targetMs, bufferMin });
      if (!ranked.length) return send(res, 200, { error: 'no_route', mode });
      return send(res, 200, { mode, nowMs: now, targetMs, routes: ranked });
    }

    // ── 키링(보드 또는 화면 속 가상 키링)이 부르는 곳
    if (req.method === 'POST' && p === '/api/device/hello') {
      const r = hub.hello(now);
      return r.error ? send(res, 503, r) : txt ? send(res, 200, asText(r), 'text/plain') : send(res, 200, r);
    }
    if (req.method === 'GET' && p === '/api/device/guide') {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const r = hub.poll(tok, now);
      if (r.error) return send(res, 401, txt ? 'error=unknown\n' : r, txt ? 'text/plain' : undefined);
      if (!txt) return send(res, 200, r);
      const g = r.guide;
      return send(res, 200, asText({
        paired: r.paired ? 1 : 0, now: Math.floor(r.now / 1000),
        ...(g ? { id: g.id, mode: g.mode === 'schedule' ? 'SCH' : 'EST', leave: Math.floor(g.leaveAt / 1000), first: g.first, exp: Math.floor(g.expiresAt / 1000) } : { id: '' }),
      }), 'text/plain');
    }

    // ── 휴대폰 웹이 부르는 곳
    if (req.method === 'GET' && p === '/api/keyring/status') return send(res, 200, hub.status(session, now));
    if (req.method === 'POST' && p.startsWith('/api/keyring/')) {
      const body = await readJson(req);
      const r = p.endsWith('/pair') ? hub.pair(session, body.code, now)
        : p.endsWith('/send') ? hub.send(session, body.guide)
        : p.endsWith('/clear') ? hub.clear(session)
        : p.endsWith('/unpair') ? hub.unpair(session) : null;
      if (r) return send(res, r.error ? 400 : 200, r);
    }
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    const code = e.code === 'quota' ? 'quota' : e.code === 'provider_error' ? 'provider_error' : 'bad_request';
    console.error(`[${new Date().toISOString()}] ${req.method} ${p} → ${code}${e.detail ? ' (' + e.detail + ')' : ''}`);   // 주소·좌표는 적지 않는다
    send(res, code === 'bad_request' ? 400 : 502, { error: code, detail: e.detail || '' });
  }
});

server.listen(PORT, () => {
  console.log(`경로 자료: ${KAKAO ? '카카오맵(실제)' : '가상 경로 (KAKAO_REST_API_KEY 없음)'}`);
  console.log(`PC에서 열기      http://localhost:${PORT}`);
  console.log(`실시간 도착 화면  http://localhost:${PORT}/live   (블루투스 키링 · 04단계)`);
  for (const list of Object.values(networkInterfaces())) for (const n of list || [])
    if (n.family === 'IPv4' && !n.internal) console.log(`폰·키링에서 열기  http://${n.address}:${PORT}   (같은 와이파이)`);
});
