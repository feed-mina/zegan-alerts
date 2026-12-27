// 실시간 도착 화면(04단계)의 API. Node 서버(server/index.mjs)와 Cloudflare Worker(worker/index.mjs)가 같이 쓴다.
// 그래서 fetch 만 쓰고 Node 전용 기능은 쓰지 않는다. 키는 env 에서만 읽고, 주소·좌표는 어디에도 남기지 않는다.
import '../shared/live.js';

const L = globalThis.TransitLive;
const KAKAO_LOCAL = 'https://dapi.kakao.com/v2/local/';
const GBUS = 'https://apis.data.go.kr/6410000/';
const SUBWAY = 'http://swopenapi.seoul.go.kr/api/subway/';
const SBUS = 'http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?';
const ODSAY = 'https://api.odsay.com/v1/api/searchPubTransPathT?';

// detail: 왜 막혔는지 짧은 이름(화면에 사유로 보여 준다). 키·주소·응답 원문은 담지 않는다.
const fail = (code, detail = '', status = 502) => Object.assign(new Error(code), { code, detail: detail || code, status });
async function getJson(url, headers = {}) {
  let res;
  try { res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(8000) }); }
  catch (e) { throw fail('provider_error', e?.name === 'TimeoutError' ? 'timeout' : 'network'); }
  if (res.status === 429) throw fail('quota', 'http_429');
  const text = await res.text().catch(() => '');
  // 공공데이터포털은 키 문제를 JSON 대신 XML 로 알려 준다.
  if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE KEY IS NOT REGISTERED|INVALID_REQUEST_PARAMETER_ERROR.*KEY/i.test(text)) throw fail('provider_error', 'key_not_registered');
  if (/SERVICE ACCESS DENIED|SERVICE_ACCESS_DENIED|NO_OPENAPI_SERVICE/i.test(text)) throw fail('provider_error', 'access_denied');
  if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS/i.test(text)) throw fail('quota', 'limit_exceeded');
  if (res.status !== 200) throw fail('provider_error', 'http_' + res.status);
  try { return JSON.parse(text); } catch { throw fail('provider_error', /^\s*</.test(text) ? 'not_json_xml' : 'not_json'); }
}
const kakao = (path, params, key) => getJson(KAKAO_LOCAL + path + '?' + new URLSearchParams(params), { Authorization: 'KakaoAK ' + key });
const inKorea = (lon, lat) => Number.isFinite(lon) && Number.isFinite(lat) && lon >= 124 && lon <= 132 && lat >= 33 && lat <= 39;

// 주소 한 줄 → 좌표. 도로명 주소가 안 잡히면 장소 이름으로 한 번 더 찾는다.
async function geocode(q, key) {
  const addr = await kakao('search/address.json', { query: q, size: 1 }, key);
  let d = addr.documents?.[0];
  if (!d) d = (await kakao('search/keyword.json', { query: q, size: 1 }, key)).documents?.[0];
  if (!d) return null;
  return { name: d.place_name || d.road_address?.address_name || d.address_name || q, lon: Number(d.x), lat: Number(d.y) };
}

// 좌표 → 그 자리의 주소 한 줄(도로명이 없으면 지번). 「지금 위치로 시작」한 구간에 붙일 이름이다.
async function addressAt(lon, lat, key) {
  const d = (await kakao('geo/coord2address.json', { x: lon, y: lat }, key)).documents?.[0];
  const name = L.clean(d?.road_address?.address_name || d?.address?.address_name);
  return name ? { name } : null;
}

// 좌표 둘레 1.5km 안의 전철역. 같은 역의 여러 노선은 한 줄로 묶는다.
async function nearbySubway(lon, lat, key) {
  const json = await kakao('search/category.json', { category_group_code: 'SW8', x: lon, y: lat, radius: 1500, sort: 'distance', size: 10 }, key);
  const seen = new Map();
  for (const d of json.documents || []) {
    const station = L.stationName(d.place_name);
    if (!station) continue;
    const line = L.clean(d.place_name).split(' ').slice(1).join(' ');
    const dist = Number(d.distance);
    const cur = seen.get(station);
    if (cur) { if (line && !cur.lines.includes(line)) cur.lines.push(line); }
    else seen.set(station, { station, lines: line ? [line] : [], dist, walk: L.walkMin(dist) });
  }
  return [...seen.values()].slice(0, 5);
}

// 좌표 둘레 500m 안의 경기 버스 정류소.
async function nearbyGbus(lon, lat, key) {
  const json = await getJson(GBUS + 'busstationservice/v2/getBusStationAroundListv2?' + new URLSearchParams({ serviceKey: key, x: lon, y: lat, format: 'json' }));
  const items = json?.response?.msgBody?.busStationAroundList;
  return (Array.isArray(items) ? items : items ? [items] : [])
    .map((s) => ({ id: String(s.stationId ?? ''), name: L.clean(s.stationName), no: L.clean(s.mobileNo), dist: Number(s.distance), walk: L.walkMin(Number(s.distance)) }))
    .filter((s) => /^\d{1,12}$/.test(s.id) && s.name)
    .sort((a, b) => (a.dist || 0) - (b.dist || 0)).slice(0, 6);
}

// 서울 버스 도착(정류소 고유번호 5자리).
async function fetchSbus(arsId, key) {
  const json = await getJson(SBUS + new URLSearchParams({ serviceKey: key, arsId, resultType: 'json' }));
  const cd = String(json?.msgHeader?.headerCd ?? '0');
  if (cd !== '0' && cd !== '4') throw fail('provider_error', 'seoul_' + cd);   // 4 = 결과 없음
  return L.normalizeSbus(json);
}

// ODsay 대중교통 길찾기. 키는 서버 IP 를 등록한 「서버용」 키여야 한다.
const ODSAY_FAIL = { '-98': 'too_close', '-99': 'no_route', 3: 'no_route', 4: 'no_route', 5: 'no_route', 6: 'out_of_area' };
async function odsayRoutes(sx, sy, ex, ey, key) {
  const json = await getJson(ODSAY + new URLSearchParams({ SX: sx, SY: sy, EX: ex, EY: ey, OPT: 0, apiKey: key }));
  const err = Array.isArray(json?.error) ? json.error[0] : json?.error;
  if (err) {
    const code = String(err.code ?? '');
    if (ODSAY_FAIL[code]) return { routes: [], reason: ODSAY_FAIL[code] };
    const msg = String(err.message ?? err.msg ?? '');
    throw fail('provider_error', /apikey|auth|ip|platform/i.test(msg) || code === '500' && /key/i.test(msg) ? 'odsay_key' : 'odsay_' + (code || 'error'));
  }
  return { routes: L.normalizeOdsay(json), reason: '' };
}

const MOCK_PLACE = { name: '가상 주소', lon: 127.0276, lat: 37.4979 };
const MOCK_NEAR = {
  subway: [{ station: '가상역 가', lines: ['가상선'], dist: 330, walk: 5 }, { station: '가상역 나', lines: ['가상선'], dist: 870, walk: 13 }],
  bus: [{ id: '900001', name: '가상 정류장 A', no: '00001', dist: 210, walk: 3 }, { id: '900002', name: '가상 정류장 B', no: '00002', dist: 400, walk: 6 }],
};

// 한 정류장·역의 도착 정보. 알림(server/alert.mjs)도 같이 쓴다.
export const validStation = (s) => /^[가-힣A-Za-z0-9() .·-]{1,20}$/.test(s);
export const validStop = (s) => /^\d{1,12}$/.test(s);
export const liveKeys = (env) => ({ kakao: env.KAKAO_REST_API_KEY || '', subway: env.REAL_TIME_STATION_ARRIVAL || '', gbus: env.GYEONGGI_ARR_INFO_BY || '', sbus: env.SEOUL_ARR_INFO_BY || '', odsay: env.ODSAY_API_KEY || '' });
export async function fetchArrivals(type, id, keys, nowMs) {
  if (type === 'subway') {
    if (!keys.subway) return { rows: L.mockRows('subway', nowMs), mode: 'mock' };
    const json = await getJson(SUBWAY + encodeURIComponent(keys.subway) + '/json/realtimeStationArrival/0/20/' + encodeURIComponent(id));
    return { rows: L.normalizeSubway(json), mode: 'real' };
  }
  if (type === 'sbus') {
    if (!keys.sbus) return { rows: L.mockRows('sbus', nowMs), mode: 'mock' };
    return { rows: await fetchSbus(id, keys.sbus), mode: 'real' };
  }
  if (!keys.gbus) return { rows: L.mockRows('gbus', nowMs), mode: 'mock' };
  const json = await getJson(GBUS + 'busarrivalservice/v2/getBusArrivalListv2?' + new URLSearchParams({ serviceKey: keys.gbus, stationId: id, format: 'json' }));
  return { rows: L.normalizeGbus(json), mode: 'real' };
}

// url: 요청 주소(URL), env: 키가 든 객체, pass: 요청에 실려 온 암호. 돌려주는 값: { status, body }
export async function liveApi(url, env, nowMs, pass = '') {
  const p = url.pathname, q = url.searchParams;
  const keys = liveKeys(env);
  const locked = !!env.LIVE_PASSCODE;
  if (p === '/api/live/health') return { status: 200, body: { ok: true, locked, real: { place: !!keys.kakao, subway: !!keys.subway, gbus: !!keys.gbus, sbus: !!keys.sbus, route: !!keys.odsay } } };
  // 인터넷에 올렸을 때 남이 내 키를 쓰지 못하게 하는 암호(LIVE_PASSCODE). 비워 두면 묻지 않는다.
  if (locked && pass !== env.LIVE_PASSCODE) return { status: 401, body: { error: 'need_pass' } };
  // 화면의 암호 칸이 「맞는지」만 묻는 곳. 위 줄을 통과했으면 맞다.
  if (p === '/api/live/auth') return { status: 200, body: { ok: true } };

  if (p === '/api/live/geocode') {
    const text = (q.get('q') || '').trim().slice(0, 80);
    if (text.length < 2) return { status: 400, body: { error: 'bad_query' } };
    if (!keys.kakao) return { status: 200, body: { place: MOCK_PLACE, mode: 'mock' } };
    const place = await geocode(text, keys.kakao);
    if (!place || !inKorea(place.lon, place.lat)) return { status: 200, body: { place: null, mode: 'kakao' } };
    return { status: 200, body: { place, mode: 'kakao' } };
  }

  // 지금 위치의 주소 이름. 좌표도 주소도 기록하지 않는다. 열쇠가 없으면 이름 없이 답한다.
  if (p === '/api/live/address') {
    const lon = Number(q.get('lon')), lat = Number(q.get('lat'));
    if (!inKorea(lon, lat)) return { status: 400, body: { error: 'out_of_range' } };
    if (!keys.kakao) return { status: 200, body: { place: null, mode: 'mock' } };
    return { status: 200, body: { place: await addressAt(lon, lat, keys.kakao), mode: 'kakao' } };
  }

  if (p === '/api/live/nearby') {
    const lon = Number(q.get('lon')), lat = Number(q.get('lat'));
    if (!inKorea(lon, lat)) return { status: 400, body: { error: 'out_of_range' } };
    const out = { subway: MOCK_NEAR.subway, bus: MOCK_NEAR.bus, mode: { subway: 'mock', bus: 'mock' } };
    if (keys.kakao) { out.subway = await nearbySubway(lon, lat, keys.kakao); out.mode.subway = 'kakao'; }
    if (keys.gbus) {
      try { out.bus = await nearbyGbus(lon, lat, keys.gbus); out.mode.bus = 'gbus'; }
      catch (e) { out.bus = []; out.mode.bus = 'error'; out.busError = e.detail || 'provider_error'; }   // 버스 쪽이 막혀도 전철 목록은 돌려준다
    }
    return { status: 200, body: out };
  }

  // 출발 좌표 → 도착 좌표 대중교통 경로. 좌표는 기록하지 않는다.
  if (p === '/api/live/route') {
    const sx = Number(q.get('sx')), sy = Number(q.get('sy')), ex = Number(q.get('ex')), ey = Number(q.get('ey'));
    if (!inKorea(sx, sy) || !inKorea(ex, ey)) return { status: 400, body: { error: 'out_of_range' } };
    if (!keys.odsay) return { status: 200, body: { routes: L.mockRoutes(), mode: 'mock', reason: '' } };
    const r = await odsayRoutes(sx, sy, ex, ey, keys.odsay);
    return { status: 200, body: { routes: r.routes.slice(0, 6), mode: 'odsay', reason: r.reason } };
  }

  if (p === '/api/live/arrivals') {
    const type = q.get('type');
    if (type === 'subway') {
      const station = (q.get('station') || '').trim();
      if (!validStation(station)) return { status: 400, body: { error: 'bad_station' } };
      return { status: 200, body: { ...(await fetchArrivals('subway', station, keys, nowMs)), at: nowMs } };
    }
    if (type === 'gbus') {
      const stopId = q.get('stop') || '';
      if (!validStop(stopId)) return { status: 400, body: { error: 'bad_stop' } };
      return { status: 200, body: { ...(await fetchArrivals('gbus', stopId, keys, nowMs)), at: nowMs } };
    }
    if (type === 'sbus') {
      const ars = q.get('stop') || '';
      if (!/^\d{5}$/.test(ars)) return { status: 400, body: { error: 'bad_stop' } };
      return { status: 200, body: { ...(await fetchArrivals('sbus', ars, keys, nowMs)), at: nowMs } };
    }
    return { status: 400, body: { error: 'bad_type' } };
  }
  return { status: 404, body: { error: 'not_found' } };
}
