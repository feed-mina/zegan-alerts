// K10 펫(재간이, zegan-pat)의 가사 화면이 부르는 곳.
//   POST /api/pet/now        폰(또는 시험용 PC)이 "지금 이 노래를 틀고 있어요"를 알린다 { title, artist, album, durationSec, posMs, playing }
//   GET  /api/pet/music      재간이가 "지금 노래"와 가사를 받아 간다 (?have=<곡 id> 이면 가사는 다시 안 보낸다)
//   POST /api/pet/recognize  재간이가 녹음한 소리를 보내면 노래 맞히기 서비스(AudD)에 물어 곡과 가사를 돌려준다
// 가사는 공개 가사 창고 LRCLIB(lrclib.net)에서 찾는다. 열쇠가 필요 없다.
// 지키는 것: 곡 이름·가사·녹음은 메모리에만 두고 로그·파일에 남기지 않는다. 열쇠(AUDD_API_TOKEN)는 env 에서만 읽는다.
// 실제 LRCLIB·AudD 를 불러 본 적은 없다. 주고받는 모양은 공식 설명을 읽고 맞췄다.

const LRCLIB = 'https://lrclib.net/api/';
const AUDD = 'https://api.audd.io/';
const UA = 'zegan-alerts (https://github.com/feed-mina/zegan-alerts)';
const MAX_LINES = 200, MAX_LINE = 120, MAX_AUDIO = 3_000_000;
const STALE_MS = 10 * 60_000;      // 폰이 10분 넘게 소식이 없으면 "노래 없음"으로 본다

const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

// 곡을 가리는 짧은 이름. 같은 곡이면 같은 값이 나온다.
export function songId(title, artist) {
  let h = 5381;
  for (const ch of (title + '\n' + artist).toLowerCase()) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

// "[01:23.45] 가사" 줄들을 { t: 1000분의 1초, s: 글 } 로 바꾼다. 빈 줄은 뺀다. 한 줄에 시간이 여러 개면 각각 넣는다.
export function parseLrc(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const times = [];
    let rest = raw;
    for (;;) {
      const m = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(rest);
      if (!m) break;
      const frac = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) : 0;
      times.push(Number(m[1]) * 60_000 + Number(m[2]) * 1000 + frac);
      rest = rest.slice(m[0].length);
    }
    const s = str(rest, MAX_LINE);
    if (!times.length || !s) continue;
    for (const t of times) out.push({ t, s });
  }
  return out.sort((a, b) => a.t - b.t).slice(0, MAX_LINES);
}

// 시간 없는 가사: 줄마다 { t: -1, s }. 빈 줄은 한 줄만 남긴다(연 구분).
export function parsePlain(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = str(raw, MAX_LINE);
    if (!s && (!out.length || !out[out.length - 1].s)) continue;
    out.push({ t: -1, s });
  }
  while (out.length && !out[out.length - 1].s) out.pop();
  return out.slice(0, MAX_LINES);
}

// LRCLIB 기록 하나 → { kind, lines }
export function fromRecord(rec) {
  if (!rec || rec.instrumental) return { kind: 'none', lines: [] };
  const sync = parseLrc(rec.syncedLyrics);
  if (sync.length) return { kind: 'sync', lines: sync };
  const plain = parsePlain(rec.plainLyrics);
  if (plain.length) return { kind: 'plain', lines: plain };
  return { kind: 'none', lines: [] };
}

async function lrcGet(path, params, fetchImpl) {
  let res;
  try { res = await fetchImpl(LRCLIB + path + '?' + new URLSearchParams(params), { headers: { 'User-Agent': UA, 'Lrclib-Client': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }); }
  catch { return null; }
  if (res.status !== 200) return null;
  try { return await res.json(); } catch { return null; }
}

// 가사 찾기: 곡 이름·가수(·앨범·길이)로 딱 맞는 것을 먼저 찾고, 없으면 검색해서 가사가 있는 첫 곡을 쓴다.
export async function findLyrics({ title, artist, album, durationSec }, fetchImpl = fetch) {
  const q = { track_name: title, artist_name: artist };
  if (album) q.album_name = album;
  if (durationSec > 0) q.duration = String(Math.round(durationSec));
  let rec = await lrcGet('get', q, fetchImpl);
  if (!rec) {
    const list = await lrcGet('search', { track_name: title, artist_name: artist }, fetchImpl);
    if (Array.isArray(list)) rec = list.find((r) => r && (r.syncedLyrics || r.plainLyrics)) || list[0] || null;
  }
  return fromRecord(rec);
}

// 폰이 보낸 "지금 노래" 다듬기. 곡 이름이 없으면 null (= 노래 없음)
export function cleanNow(body) {
  const title = str(body?.title, 120);
  if (!title) return null;
  return {
    title, artist: str(body?.artist, 120), album: str(body?.album, 120),
    durationSec: num(body?.durationSec, 0, 3600, 0), posMs: num(body?.posMs, 0, 3_600_000, 0), playing: body?.playing !== false,
  };
}

// 메모리 보관함. 서버를 다시 켜면 비워진다.
export function musicMemory() { return { now: null, cache: new Map() }; }

async function lyricsFor(mem, song, fetchImpl) {
  const id = songId(song.title, song.artist);
  let hit = mem.cache.get(id);
  if (!hit) {
    hit = await findLyrics(song, fetchImpl);
    mem.cache.set(id, hit);
    if (mem.cache.size > 50) mem.cache.delete(mem.cache.keys().next().value);
  }
  return { id, ...hit };
}

// 재간이에게 줄 "지금 노래". have 가 같은 곡이면 가사는 뺀다.
export function musicView(mem, nowMs, have = '') {
  const n = mem.now;
  if (!n || nowMs - n.at > STALE_MS) return { id: '' };
  let pos = n.posMs + (n.playing ? nowMs - n.at : 0);
  if (n.durationSec > 0 && pos > n.durationSec * 1000 + 5000) return { id: '' };   // 곡이 끝났는데 소식이 없다
  const out = { id: n.id, title: n.title, artist: n.artist, kind: n.kind, posMs: Math.round(pos), playing: n.playing };
  if (have !== n.id) out.lines = n.lines;
  return out;
}

// 노래 맞히기: 녹음(바이트)을 AudD 에 보낸다. 돌려주는 값: { title, artist, album } 또는 null (못 맞힘)
export async function recognizeSong(audio, token, fetchImpl = fetch) {
  const form = new FormData();
  form.set('api_token', token);
  form.set('file', new Blob([audio], { type: 'audio/wav' }), 'song.wav');
  let res;
  try { res = await fetchImpl(AUDD, { method: 'POST', body: form, signal: AbortSignal.timeout(20_000) }); }
  catch { throw Object.assign(new Error('provider_error'), { code: 'provider_error', detail: 'audd_network' }); }
  let json = null;
  try { json = await res.json(); } catch { /* 아래에서 처리 */ }
  if (res.status !== 200 || !json || json.status !== 'success') {
    const code = json?.error?.error_code;
    throw Object.assign(new Error('provider_error'), { code: code === 901 || code === 902 ? 'quota' : 'provider_error', detail: 'audd_' + (code || res.status) });
  }
  const r = json.result;
  if (!r || !r.title) return null;
  return { title: str(r.title, 120), artist: str(r.artist, 120), album: str(r.album, 120) };
}

// /api/pet/* 요청. body: /now 는 JSON 객체, /recognize 는 녹음 바이트(Uint8Array). 돌려주는 값: { status, body }
export async function musicApi(method, path, query, body, env, pass, mem, nowMs, fetchImpl = fetch) {
  if (env.LIVE_PASSCODE && pass !== env.LIVE_PASSCODE) return { status: 401, body: { error: 'need_pass' } };

  if (path === '/api/pet/music' && method === 'GET') return { status: 200, body: musicView(mem, nowMs, str(query.get('have'), 16)) };

  if (path === '/api/pet/now' && method === 'POST') {
    const song = cleanNow(body);
    if (!song) { mem.now = null; return { status: 200, body: { ok: true, id: '' } }; }
    const id = songId(song.title, song.artist);
    if (mem.now && mem.now.id === id) {            // 같은 곡: 위치와 재생 여부만 고친다
      Object.assign(mem.now, { posMs: song.posMs, playing: song.playing, at: nowMs, durationSec: song.durationSec || mem.now.durationSec });
      return { status: 200, body: { ok: true, id, kind: mem.now.kind } };
    }
    const ly = await lyricsFor(mem, song, fetchImpl);
    mem.now = { ...song, id, kind: ly.kind, lines: ly.lines, at: nowMs };
    return { status: 200, body: { ok: true, id, kind: ly.kind, lines: ly.lines.length } };
  }

  if (path === '/api/pet/recognize' && method === 'POST') {
    if (!env.AUDD_API_TOKEN) return { status: 503, body: { error: 'no_key' } };
    if (!body || !body.length) return { status: 400, body: { error: 'no_audio' } };
    if (body.length > MAX_AUDIO) return { status: 413, body: { error: 'too_large' } };
    const song = await recognizeSong(body, env.AUDD_API_TOKEN, fetchImpl);
    if (!song) return { status: 200, body: { found: false } };
    const ly = await lyricsFor(mem, { ...song, durationSec: 0 }, fetchImpl);
    return { status: 200, body: { found: true, id: ly.id, title: song.title, artist: song.artist, kind: ly.kind, posMs: 0, playing: false, lines: ly.lines } };
  }

  return { status: 404, body: { error: 'not_found' } };
}
