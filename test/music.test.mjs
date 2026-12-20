import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanNow, findLyrics, fromRecord, musicApi, musicMemory, musicView, parseLrc, parsePlain, recognizeSong, songId } from '../server/music.mjs';

const ENV = { LIVE_PASSCODE: 'p' };
const Q = (s = '') => new URLSearchParams(s);
const SYNC = '[00:04.00] 첫차가 오는 소리에\n[00:08.50] 눈을 비비고 일어나\n\n[00:12.00]\n[00:16.2] 가방은 조금 무겁네';
// LRCLIB 흉내: get 은 rec 을, search 는 list 를 돌려준다. 부른 주소를 calls 에 적는다.
function lrclib({ rec = null, list = [], calls = [] } = {}) {
  return async (url, opt) => {
    calls.push({ url: String(url), opt });
    if (String(url).includes('/api/get?')) return rec ? Response.json(rec) : Response.json({ code: 404, name: 'TrackNotFound' }, { status: 404 });
    if (String(url).includes('/api/search?')) return Response.json(list);
    throw new Error('unexpected ' + url);
  };
}

test('박자 가사 읽기: 시간 순서, 빈 줄 빼기, 소수 자리', () => {
  const l = parseLrc(SYNC);
  assert.deepEqual(l, [{ t: 4000, s: '첫차가 오는 소리에' }, { t: 8500, s: '눈을 비비고 일어나' }, { t: 16200, s: '가방은 조금 무겁네' }]);
  assert.deepEqual(parseLrc('[00:10.00][00:02.00] 후렴'), [{ t: 2000, s: '후렴' }, { t: 10000, s: '후렴' }]);
  assert.deepEqual(parseLrc('시간 없는 줄\n[ar: 가수]'), []);
  assert.equal(parseLrc(Array.from({ length: 300 }, (_, i) => `[00:${String(i % 60).padStart(2, '0')}.00] 줄`).join('\n')).length, 200);
});

test('글 가사 읽기: 빈 줄은 하나만, 앞뒤 빈 줄 빼기', () => {
  assert.deepEqual(parsePlain('\n\n가\n나\n\n\n다\n\n').map((x) => x.s), ['가', '나', '', '다']);
  assert.equal(parsePlain('가')[0].t, -1);
});

test('가사 종류 정하기: 박자 > 글 > 없음, 연주곡은 없음', () => {
  assert.equal(fromRecord({ syncedLyrics: SYNC, plainLyrics: '가' }).kind, 'sync');
  assert.equal(fromRecord({ syncedLyrics: null, plainLyrics: '가\n나' }).kind, 'plain');
  assert.equal(fromRecord({ instrumental: true, plainLyrics: '가' }).kind, 'none');
  assert.equal(fromRecord(null).kind, 'none');
});

test('가사 찾기: 딱 맞는 곡이 없으면 검색 결과에서 가사 있는 곡', async () => {
  const calls = [];
  const hit = await findLyrics({ title: '새벽 버스', artist: '가수', album: '', durationSec: 200.4 }, lrclib({ rec: { syncedLyrics: SYNC }, calls }));
  assert.equal(hit.kind, 'sync');
  assert.match(calls[0].url, /track_name=%EC%83%88%EB%B2%BD\+%EB%B2%84%EC%8A%A4/);
  assert.match(calls[0].url, /duration=200/);
  assert.match(calls[0].opt.headers['User-Agent'], /zegan-alerts/);
  const viaSearch = await findLyrics({ title: 'a', artist: 'b', durationSec: 0 }, lrclib({ list: [{ id: 1 }, { id: 2, plainLyrics: '가\n나' }] }));
  assert.equal(viaSearch.kind, 'plain');
  assert.equal((await findLyrics({ title: 'a', artist: 'b', durationSec: 0 }, lrclib())).kind, 'none');
  assert.equal((await findLyrics({ title: 'a', artist: 'b', durationSec: 0 }, async () => { throw new Error('down'); })).kind, 'none');
});

test('지금 노래 다듬기', () => {
  assert.equal(cleanNow({ title: '  ' }), null);
  assert.deepEqual(cleanNow({ title: ' 곡\n', artist: 7, posMs: -5, durationSec: 99999, playing: false }), { title: '곡', artist: '7', album: '', durationSec: 3600, posMs: 0, playing: false });
  assert.equal(songId('A', 'b'), songId('a', 'B'));
  assert.notEqual(songId('a', 'b'), songId('a', 'c'));
});

test('암호가 다르면 막는다', async () => {
  const mem = musicMemory();
  assert.equal((await musicApi('GET', '/api/pet/music', Q(), null, ENV, 'x', mem, 0)).status, 401);
  assert.equal((await musicApi('GET', '/api/pet/music', Q(), null, {}, '', mem, 0)).status, 200);   // 암호를 안 정했으면 묻지 않는다
  assert.equal((await musicApi('GET', '/api/pet/else', Q(), null, ENV, 'p', mem, 0)).status, 404);
});

test('폰이 알리면 재간이가 받아 간다: 가사는 한 번만, 위치는 흐른 만큼', async () => {
  const mem = musicMemory(), calls = [];
  const f = lrclib({ rec: { syncedLyrics: SYNC }, calls });
  assert.deepEqual((await musicApi('GET', '/api/pet/music', Q(), null, ENV, 'p', mem, 1000)).body, { id: '' });
  const r = await musicApi('POST', '/api/pet/now', Q(), { title: '새벽 버스', artist: '가수', durationSec: 200, posMs: 3000, playing: true }, ENV, 'p', mem, 10_000, f);
  assert.equal(r.body.kind, 'sync');
  const v = (await musicApi('GET', '/api/pet/music', Q(), null, ENV, 'p', mem, 12_500)).body;
  assert.equal(v.title, '새벽 버스');
  assert.equal(v.posMs, 5500);                       // 3초 + 2.5초 흐름
  assert.equal(v.lines.length, 3);
  const again = (await musicApi('GET', '/api/pet/music', Q('have=' + v.id), null, ENV, 'p', mem, 13_000)).body;
  assert.equal(again.lines, undefined);              // 같은 곡이면 가사는 다시 안 보낸다
  // 같은 곡을 멈춤: 가사 창고를 다시 부르지 않고, 위치가 멈춘다
  await musicApi('POST', '/api/pet/now', Q(), { title: '새벽 버스', artist: '가수', posMs: 9000, playing: false }, ENV, 'p', mem, 20_000, f);
  assert.equal(calls.length, 1);
  assert.equal((await musicApi('GET', '/api/pet/music', Q(), null, ENV, 'p', mem, 60_000)).body.posMs, 9000);
  // 노래 끔
  await musicApi('POST', '/api/pet/now', Q(), { title: '' }, ENV, 'p', mem, 61_000, f);
  assert.deepEqual((await musicApi('GET', '/api/pet/music', Q(), null, ENV, 'p', mem, 62_000)).body, { id: '' });
});

test('오래 소식이 없거나 곡이 끝났으면 노래 없음', () => {
  const mem = musicMemory();
  mem.now = { id: 'x', title: 't', artist: 'a', kind: 'none', lines: [], posMs: 0, playing: true, durationSec: 100, at: 0 };
  assert.equal(musicView(mem, 50_000).id, 'x');
  assert.equal(musicView(mem, 106_000).id, '');      // 100초짜리 곡인데 106초가 지남
  mem.now.durationSec = 0;
  assert.equal(musicView(mem, 9 * 60_000).id, 'x');
  assert.equal(musicView(mem, 11 * 60_000).id, '');  // 10분 넘게 소식 없음
});

test('노래 맞히기: 열쇠 없음 · 맞힘 · 못 맞힘 · 한도 넘음', async () => {
  const mem = musicMemory(), audio = new Uint8Array([1, 2, 3]);
  assert.equal((await musicApi('POST', '/api/pet/recognize', Q(), audio, ENV, 'p', mem, 0)).status, 503);
  const env = { ...ENV, AUDD_API_TOKEN: 'k' };
  assert.equal((await musicApi('POST', '/api/pet/recognize', Q(), new Uint8Array(0), env, 'p', mem, 0)).status, 400);
  assert.equal((await musicApi('POST', '/api/pet/recognize', Q(), new Uint8Array(3_000_001), env, 'p', mem, 0)).status, 413);
  const sent = [];
  const f = async (url, opt) => {
    if (String(url).startsWith('https://api.audd.io/')) { sent.push(opt); return Response.json({ status: 'success', result: { artist: '가수', title: '노랑 병아리', album: '앨범', timecode: '00:42' } }); }
    return lrclib({ rec: { plainLyrics: '가\n나' } })(url, opt);
  };
  const r = (await musicApi('POST', '/api/pet/recognize', Q(), audio, env, 'p', mem, 0, f)).body;
  assert.equal(r.found, true);
  assert.equal(r.title, '노랑 병아리');
  assert.equal(r.kind, 'plain');
  assert.equal(r.lines.length, 2);
  assert.equal(sent[0].body.get('api_token'), 'k');
  assert.equal(sent[0].body.get('file').size, 3);
  assert.equal(mem.now, null);                       // 들어서 맞힌 곡은 "폰에서 트는 곡"을 바꾸지 않는다
  assert.equal(await recognizeSong(audio, 'k', async () => Response.json({ status: 'success', result: null })), null);
  await assert.rejects(recognizeSong(audio, 'k', async () => Response.json({ status: 'error', error: { error_code: 901 } })), (e) => e.code === 'quota');
  await assert.rejects(recognizeSong(audio, 'k', async () => { throw new Error('down'); }), (e) => e.code === 'provider_error');
});
