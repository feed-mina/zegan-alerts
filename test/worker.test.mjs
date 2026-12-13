import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../worker/index.mjs';

// Cloudflare 가 주는 화면 저장소(ASSETS)를 흉내 낸다: dist/live 에는 index.html 하나뿐이다.
const ASSETS = { fetch: async (req) => new URL(req.url).pathname === '/' ? new Response('<h1>도착 키링</h1>', { status: 200 }) : new Response('없음', { status: 404 }) };
const call = (path) => worker.fetch(new Request('https://zegan-alerts.example.workers.dev' + path), { ASSETS });

test('화면 주소: / 와 /live 둘 다 같은 화면을 준다', async () => {
  for (const p of ['/', '/live', '/live/']) {
    const r = await call(p);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /도착 키링/);
  }
  assert.equal((await call('/nothing')).status, 404);
});

test('API 주소는 화면 저장소로 가지 않는다', async () => {
  const r = await call('/api/live/health');
  assert.equal(r.status, 200);
  assert.equal(typeof (await r.json()).real, 'object');
});
