import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../shared/live.js';
import { liveApi } from '../server/live-api.mjs';
import { fileStore } from '../server/file-store.mjs';
import { cleanPlans } from '../server/alert.mjs';

const L = globalThis.TransitLive;
const u = (s) => new URL('http://x' + s);

// ODsay 응답 모양(공식 문서의 항목 이름). 값은 만든 것이다.
const ODSAY = { result: { path: [
  { pathType: 3, info: { totalTime: 52, payment: 1650, busTransitCount: 1, subwayTransitCount: 1, totalWalk: 610, lastEndStation: '사당' },
    subPath: [
      { trafficType: 3, sectionTime: 4, distance: 280 },
      { trafficType: 2, sectionTime: 15, stationCount: 7, lane: [{ busNo: '7770' }, { busNo: '7780' }], startName: '화산교', endName: '수원역', startStationCityCode: 1220, startLocalStationID: '200000078', startArsID: '01-234' },
      { trafficType: 3, sectionTime: 3, distance: 200 },
      { trafficType: 1, sectionTime: 28, stationCount: 14, lane: [{ name: '수도권 4호선', subwayCode: 4 }], startName: '수원', endName: '사당', way: '사당', wayCode: 1,
        passStopList: { stations: [{ stationName: '수원' }, { stationName: '세류' }] } },
      { trafficType: 3, sectionTime: 0, distance: 0 },
    ] },
  { pathType: 1, info: { totalTime: 61, payment: 1550 },
    subPath: [
      { trafficType: 3, sectionTime: 9 },
      { trafficType: 1, sectionTime: 50, lane: [{ name: '수도권 수인.분당선', subwayCode: 116 }], startName: '화서', endName: '사당', passStopList: { stations: [{ stationName: '화서' }, { stationName: '성균관대' }] } },
    ] },
  { pathType: 2, info: { totalTime: 70 },
    subPath: [{ trafficType: 2, sectionTime: 70, lane: [{ busNo: '461' }], startName: '서울역버스환승센터', endName: '사당', startStationCityCode: 1000, startArsID: '02-115', startLocalStationID: '101000002' }] },
] } };

test('ODsay 경로: 첫 차, 첫 도보, 환승, 요약', () => {
  const rs = L.normalizeOdsay(ODSAY);
  assert.equal(rs.length, 3);
  const [a, b, c] = rs;
  assert.deepEqual([a.totalMin, a.transfers, a.firstWalkMin, a.fare], [52, 1, 4, 1650]);
  assert.deepEqual(a.first, { type: 'gbus', stop: '200000078', names: ['7770', '7780'] });
  assert.equal(L.routeText(a), '도보 4분 → 7770/7780 → 도보 3분 → 4호선');
  assert.deepEqual(b.first, { type: 'subway', station: '화서', line: '수인분당', next: '성균관대', way: '' });
  assert.deepEqual(c.first, { type: 'sbus', stop: '02115', names: ['461'] });   // 서울(1000)은 정류소 고유번호로
  assert.equal(c.firstWalkMin, 0);
  assert.deepEqual(L.normalizeOdsay({ error: [{ code: '-99', message: '검색결과 없음' }] }), []);
});

test('경로의 첫 전철과 실시간 도착 잇기: 같은 노선 · 다음 역 방면', () => {
  const rows = L.normalizeSubway({ realtimeArrivalList: [
    { subwayId: '1075', updnLine: '상행', trainLineNm: '왕십리행 - 성균관대방면', bstatnNm: '왕십리', barvlDt: '120', arvlMsg2: '2분 후', arvlCd: '99' },
    { subwayId: '1075', updnLine: '하행', trainLineNm: '인천행 - 수원방면', bstatnNm: '인천', barvlDt: '200', arvlMsg2: '3분 후', arvlCd: '99' },
    { subwayId: '1001', updnLine: '상행', trainLineNm: '청량리행 - 성균관대방면', bstatnNm: '청량리', barvlDt: '60', arvlMsg2: '1분 후', arvlCd: '99' },
  ] });
  const first = L.normalizeOdsay(ODSAY)[1].first;
  assert.deepEqual(L.routeKeys(rows, first), ['수인분당|상행']);
  assert.deepEqual(L.routeKeys(rows, { ...first, next: '없는역' }), ['수인분당|상행', '수인분당|하행']);   // 방면을 못 찾으면 같은 노선 전부
  assert.deepEqual(L.routeKeys(rows, { type: 'gbus', names: ['7770'] }), ['7770']);
  assert.ok(L.sameLine('수도권 4호선', '4호선') && L.sameLine('수인.분당선', '수인분당') && !L.sameLine('4호선', '5호선'));
});

test('서울 버스 도착 글: 분·초·몇 번째 전, 곧 도착, 운행종료', () => {
  assert.deepEqual(L.parseArrmsg('3분12초후[2번째 전]'), { etaSec: 192, away: 2 });
  assert.deepEqual(L.parseArrmsg('곧 도착'), { etaSec: 30, away: 0 });
  assert.deepEqual(L.parseArrmsg('15분후[7번째 전]'), { etaSec: 900, away: 7 });
  assert.equal(L.parseArrmsg('운행종료'), null);
  assert.equal(L.parseArrmsg('출발대기'), null);
  const rows = L.normalizeSbus({ msgHeader: { headerCd: '0' }, msgBody: { itemList: [{ rtNm: '461', arrmsg1: '5분후[3번째 전]', arrmsg2: '12분30초후[8번째 전]', adirection: '사당' }, { rtNm: '740', arrmsg1: '운행종료', arrmsg2: '운행종료' }] } });
  assert.deepEqual(rows.map((r) => [r.key, r.etaSec, r.away]), [['461', 300, 3], ['461', 750, 8]]);
});

test('경로 API: 열쇠가 없으면 가상 경로, 좌표가 이상하면 거절, ODsay 오류는 사유로', async (t) => {
  const mock = await liveApi(u('/api/live/route?sx=127.0&sy=37.5&ex=127.1&ey=37.4'), {}, 0);
  assert.equal(mock.body.mode, 'mock');
  assert.equal(mock.body.routes[0].first.stop, '900001');
  assert.equal((await liveApi(u('/api/live/route?sx=0&sy=0&ex=127.1&ey=37.4'), {}, 0)).status, 400);
  const calls = [];
  let reply = ODSAY;
  t.mock.method(globalThis, 'fetch', async (url) => { calls.push(String(url)); return new Response(JSON.stringify(reply), { status: 200 }); });
  const env = { ODSAY_API_KEY: 'a/b+c' };
  const ok = await liveApi(u('/api/live/route?sx=127.0&sy=37.5&ex=127.1&ey=37.4'), env, 0);
  assert.deepEqual([ok.body.mode, ok.body.routes.length], ['odsay', 3]);
  assert.ok(calls[0].startsWith('https://api.odsay.com/v1/api/searchPubTransPathT?') && calls[0].includes('apiKey=a%2Fb%2Bc'));
  reply = { error: [{ code: '-98', message: '출발지와 도착지가 700m 이내' }] };
  assert.deepEqual((await liveApi(u('/api/live/route?sx=127.0&sy=37.5&ex=127.1&ey=37.4'), env, 0)).body.reason, 'too_close');
  reply = { error: { code: '500', msg: '[ApiKeyAuthFailed] ApiKey authentication failed.' } };
  await assert.rejects(liveApi(u('/api/live/route?sx=127.0&sy=37.5&ex=127.1&ey=37.4'), env, 0), (e) => e.detail === 'odsay_key');
});

test('공급사 오류 사유: 등록 안 된 키(XML), 활용 신청 없음, 그냥 XML', async (t) => {
  let body = '';
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 200 }));
  const env = { GYEONGGI_ARR_INFO_BY: 'g' };
  const near = () => liveApi(u('/api/live/nearby?lon=127.0&lat=37.5'), env, 0);
  body = '<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>';
  assert.equal((await near()).body.busError, 'key_not_registered');
  body = '<cmmMsgHeader><returnAuthMsg>SERVICE ACCESS DENIED ERROR</returnAuthMsg></cmmMsgHeader>';
  assert.equal((await near()).body.busError, 'access_denied');
  body = '<response><header><resultCode>99</resultCode></header></response>';
  assert.equal((await near()).body.busError, 'not_json_xml');
});

test('서울 버스 도착 API 와 알림 계획', async (t) => {
  assert.equal((await liveApi(u('/api/live/arrivals?type=sbus&stop=02115'), {}, 0)).body.mode, 'mock');
  assert.equal((await liveApi(u('/api/live/arrivals?type=sbus&stop=2115'), {}, 0)).status, 400);
  t.mock.method(globalThis, 'fetch', async (url) => { assert.ok(String(url).startsWith('http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?')); return Response.json({ msgHeader: { headerCd: '0' }, msgBody: { itemList: [{ rtNm: '461', arrmsg1: '곧 도착' }] } }); });
  const r = await liveApi(u('/api/live/arrivals?type=sbus&stop=02115'), { SEOUL_ARR_INFO_BY: 's' }, 0);
  assert.deepEqual([r.body.mode, r.body.rows[0].key], ['real', '461']);
  const plan = cleanPlans([{ id: 'a1', type: 'sbus', stop: '02115', name: '서울역', keys: ['461'], walk: 3, days: [1], from: '07:00', to: '08:00' }]);
  assert.equal(plan[0].target, '02115');
});

test('파일 저장소: 다시 열어도 남고, 시간이 지난 표시는 사라진다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'krt-'));
  const a = await fileStore(join(dir, 'alerts.json'));
  await a.put('plans', '[1]');
  await a.put('sent:x', '1', { expirationTtl: 0.05 });
  assert.equal(await a.get('sent:x'), '1');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(await a.get('sent:x'), null);
  const b = await fileStore(join(dir, 'alerts.json'));
  assert.equal(await b.get('plans'), '[1]');
});

test('알림 계획: 전철 방향 이름의 | 를 지우지 않는다', () => {
  const plan = cleanPlans([{ id: 'a2', type: 'subway', station: '화서', name: '화서', keys: ['수인분당|상행'], walk: 9, days: [1], from: '07:00', to: '08:00' }]);
  assert.deepEqual(plan[0].keys, ['수인분당|상행']);
});

test('경로 판: 걷는 거리·지나는 역·방면, 예전 구간 글 되살리기, 세로 줄 시각', () => {
  const rs = L.normalizeOdsay({ result: { path: [{ info: { totalTime: 30 }, subPath: [
    { trafficType: 3, sectionTime: 5, distance: 340 },
    { trafficType: 1, sectionTime: 20, stationCount: 3, lane: [{ name: '수도권 1호선', subwayCode: 1 }], startName: '가', endName: '라', way: '라',
      passStopList: { stations: [{ stationName: '가' }, { stationName: '나' }, { stationName: '다' }, { stationName: '라' }] } },
    { trafficType: 3, sectionTime: 5, distance: 300 },
  ] }] } });
  const [w, t] = rs[0].legs;
  assert.equal(w.m, 340);
  assert.deepEqual([t.pass, t.way], [['나', '다'], '라']);

  assert.deepEqual(L.legsFromText('도보 6분 → 5200 → 도보 3분 → 1호선 → 도보 4분').map((l) => [l.kind, l.min, l.names.join('/')]),
    [['W', 6, ''], ['B', null, '5200'], ['W', 3, ''], ['T', null, '1호선'], ['W', 4, '']]);
  assert.deepEqual(L.legsFromText('7770/7780 외').map((l) => l.names), [['7770', '7780']]);

  const M = 60000, s = L.routeSteps(rs[0].legs, 0, 8 * M);   // 걸어서 5분, 첫 차는 8분 후
  assert.deepEqual(s.map((x) => [x.type, x.at]), [['start', 0], ['walk', undefined], ['board', 8 * M], ['ride', undefined], ['alight', 28 * M], ['walk', undefined], ['end', 33 * M]]);
  assert.equal(L.routeSteps(L.legsFromText('도보 2분 → 5200'), 0).at(-1).at, null);   // 타는 시간을 모르면 도착 시각은 비운다
});

test('내릴 때 알려 주기 시각: 내리기 N분 전, 지났거나 너무 가까우면 맞추지 않음', () => {
  const M = 60000, now = 1000 * M;
  assert.equal(L.alarmAt(now + 20 * M, 3, now), now + 17 * M);
  assert.equal(L.alarmAt(now + 3 * M + 10000, 3, now), null);   // 30초 안
  assert.equal(L.alarmAt(now + 2 * M, 3, now), null);
  assert.equal(L.alarmAt(null, 3, now), null);
});

test('지금 위치로 시작한 구간: 주소 이름을 쓰고, 모르면 처음 타는 곳으로 적는다', () => {
  assert.equal(L.originOf('화산로 263', { type: 'subway', name: '화서' }), '화산로 263');
  assert.equal(L.originOf('지금 위치', { type: 'subway', name: '사당' }), '사당역 근처');
  assert.equal(L.originOf('', { type: 'subway', name: '서울역' }), '서울역 근처');
  assert.equal(L.originOf(undefined, { type: 'gbus', name: '한양대정문' }), '한양대정문 근처');
  assert.equal(L.originOf('', null), '');
});

test('예전에 저장한 지금 위치 구간: 출발지와 저절로 붙은 이름만 고친다', () => {
  const old = (name) => ({ type: 'subway', station: name, name, origin: '지금 위치', dest: '회사' });
  const store = { trip: old('사당'), favs: [{ name: '지금 위치→회사', trip: old('사당') }, { name: '퇴근길', trip: old('강남') }, { name: '집→회사', trip: { ...old('화서'), origin: '집' } }] };
  assert.equal(L.fixOrigins(store), true);
  assert.equal(store.trip.origin, '사당역 근처');
  assert.deepEqual(store.favs.map((f) => [f.name, f.trip.origin]), [['사당역 근처→회사', '사당역 근처'], ['퇴근길', '강남역 근처'], ['집→회사', '집']]);
  assert.equal(L.fixOrigins(store), false);
  assert.equal(L.fixOrigins({ trip: null, favs: [] }), false);
});

test('좌표로 주소 이름 찾기: 도로명 먼저, 없으면 지번, 둘 다 없거나 열쇠가 없으면 비운다', async (t) => {
  const ask = (env = { KAKAO_REST_API_KEY: 'k' }, at = 'lon=127.0&lat=37.3') => liveApi(u('/api/live/address?' + at), env, 0);
  let documents = [{ road_address: { address_name: '경기 수원시 장안구 화산로 263' }, address: { address_name: '경기 수원시 장안구 천천동 1' } }], seen = '';
  t.mock.method(globalThis, 'fetch', async (url) => { seen = String(url); return Response.json({ documents }); });
  assert.deepEqual((await ask()).body, { place: { name: '경기 수원시 장안구 화산로 263' }, mode: 'kakao' });
  assert.ok(seen.startsWith('https://dapi.kakao.com/v2/local/geo/coord2address.json?x=127&y=37.3'));
  documents = [{ road_address: null, address: { address_name: '경기 수원시 장안구 천천동 1' } }];
  assert.equal((await ask()).body.place.name, '경기 수원시 장안구 천천동 1');
  documents = [];
  assert.equal((await ask()).body.place, null);
  assert.deepEqual((await ask({})).body, { place: null, mode: 'mock' });
  assert.equal((await ask(undefined, 'lon=0&lat=0')).status, 400);
  assert.equal((await ask({ LIVE_PASSCODE: 'p' })).status, 401);
});
