// 실시간 도착 화면(04단계)에서 웹·서버·테스트가 같이 쓰는 계산 모음.
// 공급사 응답 → 공통 줄(row) → 키링 화면용 줄 → 블루투스로 보낼 글(frame).
// 좌표·주소는 여기서 저장하지 않는다.
(function (g) {
  const LINE = {
    1001: '1호선', 1002: '2호선', 1003: '3호선', 1004: '4호선', 1005: '5호선', 1006: '6호선', 1007: '7호선', 1008: '8호선', 1009: '9호선',
    1032: 'GTX-A', 1063: '경의중앙', 1065: '공항철도', 1067: '경춘선', 1075: '수인분당', 1077: '신분당', 1081: '경강선', 1092: '우이신설', 1093: '서해선', 1094: '신림선',
  };

  // 키링 글꼴은 한글 한 글자가 2칸, 영어·숫자가 1칸이다(화면 한 줄 = 16칸).
  const cols = (s) => Array.from(String(s)).reduce((n, ch) => n + (ch.charCodeAt(0) < 0x80 ? 1 : 2), 0);
  function fit(s, max) {
    let out = '', used = 0;
    for (const ch of Array.from(String(s))) {
      const w = ch.charCodeAt(0) < 0x80 ? 1 : 2;
      if (used + w > max) break;
      out += ch; used += w;
    }
    return out.trim();
  }
  const clean = (s) => String(s ?? '').replace(/[|\r\n\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
  const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);

  // 카카오 장소 이름("강남역 2호선") → 전철 도착 정보에 넣을 역 이름("강남").
  function stationName(placeName) {
    const first = clean(placeName).split(' ')[0] || '';
    return first.length > 1 && first.endsWith('역') ? first.slice(0, -1) : first;
  }
  // 걷는 시간(분). 1분에 67m로 잡는다.
  const walkMin = (meters) => (Number.isFinite(meters) ? Math.max(1, Math.round(meters / 67)) : 0);

  // 수도권 전철 실시간 도착 → 공통 줄.
  function normalizeSubway(json) {
    return list(json?.realtimeArrivalList).map((t) => {
      const code = String(t.arvlCd ?? '');
      const msg = clean(t.arvlMsg2);
      const sec = num(t.barvlDt);
      const nth = /\[(\d+)\]번째 전역/.exec(msg);
      let away = NaN;                       // 몇 역 전인지. 0 = 이 역에 들어오는 중, -1 = 떠남
      if (nth) away = Number(nth[1]);
      else if (code === '2') away = -1;
      else if (code === '0' || code === '1') away = 0;
      else if (['3', '4', '5'].includes(code)) away = 1;
      else if (sec > 0) away = Math.max(1, Math.round(sec / 120));
      const lineNm = clean(t.trainLineNm);
      const dash = lineNm.indexOf(' - ');
      const dest = clean(t.bstatnNm) || (dash > 0 ? lineNm.slice(0, dash).replace(/행$/, '') : lineNm);
      const toward = dash > 0 ? lineNm.slice(dash + 3) : '';
      const line = LINE[num(t.subwayId)] || '';
      const updn = clean(t.updnLine);
      return {
        kind: 'T', key: [line, updn].join('|'), name: dest + '행', line, updn, toward,
        etaSec: sec > 0 ? sec : away === 0 ? 0 : NaN, away, seats: NaN, at: clean(t.arvlMsg3),
      };
    }).filter((r) => r.name !== '행' && (Number.isFinite(r.away) || Number.isFinite(r.etaSec)));
  }

  // 경기 버스 도착 정보(정류소 기준) → 공통 줄. 한 노선에서 가장 먼저 오는 차만 쓴다.
  function normalizeGbus(json) {
    return list(json?.response?.msgBody?.busArrivalList).map((b) => {
      const min = num(b.predictTime1), sec = num(b.predictTimeSec1);
      const seats = num(b.remainSeatCnt1);
      return {
        kind: 'B', key: clean(b.routeName), name: clean(b.routeName), line: clean(b.routeDestName), updn: '', toward: clean(b.routeDestName),
        etaSec: sec > 0 ? sec : min > 0 ? min * 60 : NaN, away: num(b.locationNo1), seats: seats >= 0 ? seats : NaN, at: clean(b.stationNm1),
      };
    }).filter((r) => r.name && (Number.isFinite(r.away) || Number.isFinite(r.etaSec)));
  }

  // 서울 버스 도착 정보(정류소 고유번호 arsId 기준) → 공통 줄. 첫째·둘째 차를 각각 한 줄로.
  //   arrmsg 예: "3분12초후[2번째 전]", "곧 도착", "운행종료", "출발대기"
  function parseArrmsg(msg) {
    const m = clean(msg);
    if (!m || /운행종료|출발대기|회차대기|정보 ?없음/.test(m)) return null;
    if (/곧 ?도착/.test(m)) return { etaSec: 30, away: 0 };
    const t = /(?:(\d+)분)?\s*(?:(\d+)초)?\s*후/.exec(m);
    const n = /\[(\d+)번째 ?전\]/.exec(m);
    const sec = t && (t[1] || t[2]) ? Number(t[1] || 0) * 60 + Number(t[2] || 0) : NaN;
    const away = n ? Number(n[1]) : NaN;
    return Number.isFinite(sec) || Number.isFinite(away) ? { etaSec: sec, away } : null;
  }
  function normalizeSbus(json) {
    const out = [];
    for (const b of list(json?.msgBody?.itemList)) {
      const name = clean(b.rtNm);
      if (!name) continue;
      for (const msg of [b.arrmsg1, b.arrmsg2]) {
        const a = parseArrmsg(msg);
        if (a) out.push({ kind: 'B', key: name, name, line: clean(b.adirection), updn: '', toward: clean(b.adirection), etaSec: a.etaSec, away: a.away, seats: NaN, at: clean(b.stNm) });
      }
    }
    return out;
  }

  // ODsay 지하철 노선 번호 → 서울 실시간 도착의 노선 이름(LINE 값과 같게). 확인하지 못한 번호는 이름으로 비교한다.
  const ODSAY_LINE = { 1: '1호선', 2: '2호선', 3: '3호선', 4: '4호선', 5: '5호선', 6: '6호선', 7: '7호선', 8: '8호선', 9: '9호선',
    101: '공항철도', 104: '경의중앙', 108: '경춘선', 109: '신분당', 112: '경강선', 113: '우이신설', 114: '서해선', 116: '수인분당', 117: '신림선' };
  const lineKey = (s) => clean(s).replace(/^수도권\s*/, '').replace(/[.·\s]/g, '').replace(/선$/, '');
  const sameLine = (a, b) => !!a && !!b && lineKey(a) === lineKey(b);

  // ODsay 대중교통 길찾기 응답 → 경로 목록. 첫 번째로 타는 차(first)를 실시간 도착과 잇는 데 쓴다.
  function normalizeOdsay(json) {
    return list(json?.result?.path).map((p, i) => {
      const info = p.info || {};
      const subs = list(p.subPath);
      const legs = subs.map((s) => {
        const t = num(s.trafficType), lanes = list(s.lane);
        const kind = t === 1 ? 'T' : t === 2 ? 'B' : 'W';
        const names = kind === 'B' ? lanes.map((l) => clean(l.busNo)).filter(Boolean) : kind === 'T' ? lanes.map((l) => ODSAY_LINE[num(l.subwayCode)] || clean(l.name).replace(/^수도권\s*/, '')).filter(Boolean) : [];
        const leg = { kind, min: Math.max(0, Math.round(num(s.sectionTime) || 0)), from: clean(s.startName), to: clean(s.endName), names, stops: num(s.stationCount) || 0, raw: s };
        if (kind === 'W') { const m = Math.round(num(s.distance)); if (m > 0) leg.m = m; }
        else {
          // 지나는 정류장·역 이름(타는 곳과 내리는 곳은 뺀다). 경로 판에서 펼쳐 보여 준다.
          const pass = list(s.passStopList?.stations).map((x) => clean(x?.stationName)).filter(Boolean);
          if (pass.length > 2) leg.pass = pass.slice(1, -1).slice(0, 60);
          if (kind === 'T' && clean(s.way)) leg.way = clean(s.way);
        }
        return leg;
      }).filter((l) => l.kind !== 'W' || l.min > 0);
      const ride = legs.find((l) => l.kind !== 'W');
      if (!ride) return null;
      const s = ride.raw;
      const firstWalk = legs[0] && legs[0].kind === 'W' ? legs[0].min : 0;
      const stations = list(s.passStopList?.stations);
      const city = String(s.startStationCityCode ?? '');
      let first;
      if (ride.kind === 'T') first = { type: 'subway', station: stationName(ride.from + '역') || ride.from, line: ride.names[0] || '', next: clean(stations[1]?.stationName), way: clean(s.way) };
      else if (city === '1000') first = { type: 'sbus', stop: String(s.startArsID ?? '').replace(/\D/g, ''), names: ride.names };
      else first = { type: 'gbus', stop: String(s.startLocalStationID ?? '').replace(/\D/g, ''), names: ride.names };
      const rides = legs.filter((l) => l.kind !== 'W');
      return {
        id: 'r' + i, totalMin: Math.round(num(info.totalTime) || legs.reduce((n, l) => n + l.min, 0)), fare: num(info.payment) || 0,
        transfers: Math.max(0, rides.length - 1), walkM: num(info.totalWalk) || 0, firstWalkMin: firstWalk, from: ride.from, to: clean(info.lastEndStation) || rides[rides.length - 1].to,
        legs: legs.map(({ raw, ...l }) => l), first,
      };
    }).filter((r) => r && r.first && (r.first.type === 'subway' ? r.first.station : r.first.stop));
  }
  // 저장된 구간에 구간 목록(legs)이 없을 때(예전에 저장한 구간) 한 줄 요약 글에서 구간을 되살린다. 타는 시간은 모른다(min: null).
  function legsFromText(text) {
    return String(text || '').split(' → ').map((x) => x.trim()).filter(Boolean).map((x) => {
      const w = x.match(/^도보 (\d+)분$/);
      if (w) return { kind: 'W', min: Number(w[1]), from: '', to: '', names: [], stops: 0 };
      const names = x.replace(/ 외$/, '').split('/').filter(Boolean);
      const subway = /(호선|선|철도)$/.test(names[0] || '') && !/^\d+$/.test(names[0]);
      return { kind: subway ? 'T' : 'B', min: null, from: '', to: '', names, stops: 0 };
    });
  }

  // 경로 판의 세로 줄: 지금(startMs) 출발 → 걷기·타기·내리기 → 도착 시각을 차례로 더한다.
  // firstWaitMs: 첫 차가 올 때까지 남은 시간(실시간). 첫 차는 걸어가서 기다린 뒤 탄다. 분을 모르는 구간이 있으면 그 뒤 시각은 비운다.
  function routeSteps(legs, startMs, firstWaitMs = 0) {
    const out = [{ type: 'start', at: startMs }];
    let t = startMs, firstRide = true;
    for (const l of legs || []) {
      const known = Number.isFinite(l.min) && t != null;
      if (l.kind === 'W') { out.push({ type: 'walk', leg: l }); t = known ? t + l.min * 60000 : null; continue; }
      if (firstRide && t != null && firstWaitMs > 0) t = Math.max(t, startMs + firstWaitMs);
      firstRide = false;
      out.push({ type: 'board', at: t, leg: l }, { type: 'ride', leg: l });
      t = known ? t + l.min * 60000 : null;
      out.push({ type: 'alight', at: t, leg: l });
    }
    out.push({ type: 'end', at: t });
    return out;
  }

  // 「지금 위치로 시작」으로 만든 구간의 출발지 이름. 주소를 알아냈으면 그 이름, 모르면 처음 타는 곳으로 적는다('사당역 근처').
  // '지금 위치'라는 글자를 저장하면 나중에 다른 곳에서 열었을 때 틀린 말이 되므로 구간에는 남기지 않는다.
  const HERE = '지금 위치';
  function originOf(name, trip) {
    const n = clean(name); if (n && n !== HERE) return n;
    const stop = clean(trip && trip.name); if (!stop) return '';
    return stop + (trip.type === 'subway' && !stop.endsWith('역') ? '역' : '') + ' 근처';
  }
  // 예전에 '지금 위치'로 저장해 둔 구간과 저절로 붙은 이름('지금 위치→회사')을 고친다. 고친 것이 있으면 true.
  function fixOrigins(store) {
    let changed = false;
    const fix = (t) => { if (!t || t.origin !== HERE) return; const o = originOf('', t); if (o) { t.origin = o; changed = true; } };
    fix(store.trip);
    for (const f of store.favs || []) {
      fix(f.trip);
      if (f.trip && f.trip.origin && String(f.name).startsWith(HERE + '→')) { f.name = f.trip.origin + String(f.name).slice(HERE.length); changed = true; }
    }
    return changed;
  }

  // 「내릴 때 알려 주기」 시각: 내리는 예상 시각에서 leadMin 분 전. 이미 지났거나 30초 안이면 null(맞출 수 없음).
  function alarmAt(alightMs, leadMin, nowMs) {
    if (!Number.isFinite(alightMs)) return null;
    const at = alightMs - leadMin * 60000;
    return at > nowMs + 30000 ? at : null;
  }

  // 경로 한 줄 요약: "도보 3분 → 7770 → 4호선 → 도보 2분"
  const routeText = (r) => r.legs.map((l) => l.kind === 'W' ? '도보 ' + l.min + '분' : (l.kind === 'B' ? l.names.slice(0, 2).join('/') + (l.names.length > 2 ? ' 외' : '') : l.names[0] || '전철')).join(' → ');

  // 전철 경로의 첫 차: 같은 노선이고 「다음 역 방면」인 열차의 방향 이름(key)을 찾는다. 못 찾으면 같은 노선 전부.
  function routeKeys(rows, first) {
    if (!first) return [];
    if (first.type !== 'subway') return (first.names || []).slice();
    const line = rows.filter((r) => sameLine(r.line, first.line));
    const toward = first.next ? line.filter((r) => r.toward && r.toward.replace(/방면$/, '').trim() === first.next) : [];
    return [...new Set((toward.length ? toward : line).map((r) => r.key))];
  }

  // 빈자리 글. 일반 버스는 빈자리를 세지 않는데도 0으로 오는 일이 있어, 0은 광역·직행(네 자리, M·G·P)일 때만 믿는다.
  // full 은 폰 화면용. 키링은 5칸뿐이라 '만석'으로 줄인다.
  function seatText(r, full = false) {
    if (!Number.isFinite(r.seats)) return '';
    if (r.seats > 0) return r.seats + '석';
    return /^[MGP]?\d{4}/.test(r.name) ? (full ? '빈자리 없음' : '만석') : '';
  }

  // 공통 줄 → 키링에 그릴 줄. keys 가 있으면 고른 방향·노선만 남긴다.
  function present(rows, { walk = 0, keys = null, max = 3 } = {}) {
    const pick = keys && keys.length ? rows.filter((r) => keys.includes(r.key)) : rows;
    const order = (r) => (r.away === -1 ? 1e9 : Number.isFinite(r.etaSec) ? r.etaSec : Number.isFinite(r.away) ? r.away * 120 : 1e8);
    return pick.slice().sort((a, b) => order(a) - order(b)).slice(0, max).map((r) => {
      const min = Number.isFinite(r.etaSec) ? Math.ceil(r.etaSec / 60) : NaN;
      const unit = r.kind === 'B' ? '정류장' : '역';
      let eta, status, msg;
      if (r.away === -1) { eta = '출발'; status = '출발'; msg = '출발했어요'; }
      else if (r.away === 0 || min === 0 || (Number.isFinite(r.etaSec) && r.etaSec <= 30)) { eta = '곧'; status = '곧 도착'; msg = walk > 1 ? '다음 차 타요' : '지금 타요'; }
      else {
        eta = Number.isFinite(min) ? min + '분' : r.away + unit;
        status = Number.isFinite(r.away) ? r.away + unit + ' 전' : min + '분 후';
        const spare = Number.isFinite(min) ? min - walk : NaN;      // 걸어가고 남는 시간
        msg = !Number.isFinite(spare) ? '' : spare < 0 ? '다음 차 타요' : spare <= 1 ? '지금 출발' : spare <= 4 ? '슬슬 준비해요' : '여유 있어요';
      }
      // 화면 선로는 4칸이다. 100 = 내 정류장, 0 = 4칸 넘게 떨어짐.
      const steps = r.away === -1 ? 0 : Number.isFinite(r.away) ? r.away : Number.isFinite(min) ? min / 2 : 4;
      const pos = Math.max(0, Math.min(100, Math.round(100 - steps * 25)));
      const extra = r.kind === 'T' ? r.line : seatText(r);
      // raw: 폰 화면에서 차를 눌러 자세히 볼 때 쓰는 원래 줄. 키링으로는 보내지 않는다.
      // sec: 키링이 스스로 줄여 갈 남은 초. 모르거나 이미 떠난 차는 -1.
      const sec = r.away !== -1 && Number.isFinite(r.etaSec) ? Math.max(0, Math.round(r.etaSec)) : -1;
      return { kind: r.kind, key: r.key, name: fit(r.name, 7), eta: fit(eta, 4), pos, status: fit(status, 10), extra: fit(extra, 5), msg: fit(msg, 14), gone: r.away === -1, sec, raw: r };
    });
  }

  // 고른 노선이 도착 정보에 하나도 없을 때 보여 줄 이름: '6502번', '7770·88번', '4호선 상행'. 고른 것이 없거나 하나라도 오면 ''.
  function missingName(rows, keys) {
    if (!keys || !keys.length || rows.some((r) => keys.includes(r.key))) return '';
    const names = keys.slice(0, 2).map((k) => k.replace('|', ' ').trim());
    return names.join('·') + (keys[0].includes('|') ? '' : '번') + (keys.length > 2 ? ' 등' : '');
  }

  // 같은 곳에서 출발하는 경로들만 남긴다(목록에서 다른 차를 눌렀을 때 쓴다). 구간에 함께 저장하므로 필요한 값만 담는다.
  const slimRoute = (x) => ({ totalMin: x.totalMin, rideMin: Math.max(0, x.totalMin - x.firstWalkMin), transfers: x.transfers, text: routeText(x), fare: x.fare, legs: x.legs || null });
  function altRoutes(routes, first) {
    const same = (f) => f && f.type === first.type && (f.type === 'subway' ? f.station === first.station : String(f.stop) === String(first.stop));
    return (routes || []).filter((x) => same(x.first)).slice(0, 5).map((x) => ({ ...slimRoute(x), first: { type: x.first.type, line: x.first.line, next: x.first.next, names: x.first.names } }));
  }
  // 누른 차(row)를 타고 도착지까지 가는 경로. 고른 경로에 맞으면 그것, 아니면 함께 찾은 경로에서 고른다. 없으면 null.
  function routeForCar(trip, row) {
    const firstOf = (route) => { const l = route && (route.legs || legsFromText(route.text)).find((x) => x.kind !== 'W'); return l && l.kind === 'B' ? { type: 'bus', names: l.names || [] } : null; };
    const fits = (first) => !!first && (first.type === 'subway' ? routeKeys([row], first).length > 0 && (!first.next || !row.toward || row.toward.replace(/방면$/, '').trim() === first.next) : (first.names || []).includes(row.key));
    if (trip.route && fits(trip.match || firstOf(trip.route))) return trip.route;
    return (trip.alts || []).find((a) => fits(a.first)) || null;
  }

  // 키링으로 보낼 글. 줄마다 "종류|값|값…", 마지막 줄은 점 하나.
  //   S|왼쪽 제목|오른쪽 글      N|지금 시각(초)      R|이름|남은 시간|B 또는 T|위치 0~100|상태|덧붙임|한마디
  //   T|걷는 분|첫 줄 남은 초|둘째 줄|셋째 줄   ← 폰 소식이 뜸해도 키링이 스스로 시간을 줄이는 데 쓴다(-1 = 모름)
  function encodeFrame({ title = '', right = '', rows = [], nowSec = 0, walk = 0 }) {
    // 윗줄은 16칸. 오른쪽 글(최대 8칸)을 먼저 두고 남는 칸에 제목을 넣는다.
    const side = fit(clean(right), 8);
    const out = ['S|' + fit(clean(title), 16 - cols(side) - (side ? 1 : 0)) + '|' + side];
    if (nowSec > 0) out.push('N|' + Math.floor(nowSec));
    rows.slice(0, 3).forEach((r, i) => {
      const head = ['R', clean(r.name), clean(r.eta), r.kind === 'B' ? 'B' : 'T', String(r.gone ? 100 : r.pos)];
      out.push((i === 0 ? head.concat(clean(r.status), clean(r.extra), clean(r.msg)) : head).join('|'));
    });
    const secs = rows.slice(0, 3).map((r) => (Number.isFinite(r.sec) ? Math.round(r.sec) : -1));
    if (secs.some((s) => s >= 0)) out.push(['T', Math.max(0, Math.min(60, Math.round(walk) || 0)), ...secs].join('|'));
    return out.join('\n') + '\n.\n';
  }
  // 키링이 남은 초로 다시 만드는 글. 보드 코드(firmware/04_ble_live 의 retime)와 같은 규칙이어야 한다.
  function retime(sec, walk) {
    if (sec <= 30) return { eta: '곧', status: '곧 도착', msg: walk > 1 ? '다음 차 타요' : '지금 타요' };
    const min = Math.ceil(sec / 60), spare = min - walk;
    return { eta: min + '분', status: null, msg: spare < 0 ? '다음 차 타요' : spare <= 1 ? '지금 출발' : spare <= 4 ? '슬슬 준비해요' : '여유 있어요' };
  }
  // 블루투스는 한 번에 20바이트씩 보낸다. 한글이 중간에서 잘려도 키링이 이어 붙인다.
  function chunks(text, size = 20) {
    const bytes = new TextEncoder().encode(text), out = [];
    for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
    return out;
  }
  // 키링 코드(firmware/04_ble_live)와 같은 규칙으로 글을 다시 읽는다. 화면 미리보기와 테스트에 쓴다.
  function decodeFrame(text) {
    const st = { title: '', right: '', nowSec: 0, rows: [], walk: 0, secs: [] };
    for (const ln of String(text).split('\n')) {
      const f = ln.split('|');
      if (f[0] === 'S') { st.title = f[1] || ''; st.right = f[2] || ''; }
      else if (f[0] === 'N') st.nowSec = Number(f[1]) || 0;
      else if (f[0] === 'T') { st.walk = Number(f[1]) || 0; st.secs = f.slice(2, 5).map(Number); }
      else if (f[0] === 'R' && st.rows.length < 3) st.rows.push({ name: f[1] || '', eta: f[2] || '', kind: f[3] === 'B' ? 'B' : 'T', pos: Math.max(0, Math.min(100, Number(f[4]) || 0)), status: f[5] || '', extra: f[6] || '', msg: f[7] || '' });
    }
    return st;
  }

  // 키가 없을 때 쓰는 가상 도착 정보. 시간이 흐르면 차가 다가온다(실제 노선이 아니다).
  function mockRows(type, nowMs) {
    const t = Math.floor(nowMs / 1000);
    const mk = (kind, name, line, updn, period, offset, seats) => {
      const etaSec = period - ((t + offset) % period);
      const away = etaSec <= 20 ? 0 : Math.max(1, Math.ceil(etaSec / 110));
      return { kind, key: kind === 'B' ? name : line + '|' + updn, name, line, updn, toward: kind === 'B' ? line : updn === '가상상행' ? '가상역 나 방면' : '가상역 가 방면', etaSec, away, seats, at: '' };
    };
    return type === 'gbus' || type === 'sbus'
      ? [mk('B', '7770', '가상 종점', '', 420, 0, 11), mk('B', '88', '가상 종점', '', 660, 200, NaN), mk('B', 'M5107', '가상 종점', '', 900, 500, 23)]
      : [mk('T', '가상종점행', '가상선', '가상상행', 360, 0, NaN), mk('T', '가상기점행', '가상선', '가상하행', 480, 150, NaN), mk('T', '가상종점행', '가상선', '가상상행', 360, 180, NaN)];
  }

  // 열쇠가 없을 때 쓰는 가상 경로. 가상 정류장 A(버스 7770·88)와 가상역 가(가상선)를 지난다.
  function mockRoutes() {
    return [
      { id: 'r0', totalMin: 42, fare: 1500, transfers: 1, walkM: 520, firstWalkMin: 3, from: '가상 정류장 A', to: '가상 도착역',
        legs: [{ kind: 'W', min: 3, from: '', to: '가상 정류장 A', names: [], stops: 0, m: 210 }, { kind: 'B', min: 18, from: '가상 정류장 A', to: '가상역 가', names: ['7770', '88'], stops: 6, pass: ['가상 정류장 B', '가상 정류장 C', '가상 정류장 D', '가상 정류장 E', '가상 정류장 F'] },
          { kind: 'W', min: 2, from: '', to: '', names: [], stops: 0 }, { kind: 'T', min: 17, from: '가상역 가', to: '가상 도착역', names: ['가상선'], stops: 7 }, { kind: 'W', min: 2, from: '', to: '', names: [], stops: 0 }],
        first: { type: 'gbus', stop: '900001', names: ['7770', '88'] } },
      { id: 'r1', totalMin: 49, fare: 1400, transfers: 0, walkM: 900, firstWalkMin: 5, from: '가상역 가', to: '가상 도착역',
        legs: [{ kind: 'W', min: 5, from: '', to: '가상역 가', names: [], stops: 0 }, { kind: 'T', min: 40, from: '가상역 가', to: '가상 도착역', names: ['가상선'], stops: 15 }, { kind: 'W', min: 4, from: '', to: '', names: [], stops: 0 }],
        first: { type: 'subway', station: '가상역 가', line: '가상선', next: '가상역 나', way: '가상역 나' } },
    ];
  }

  g.TransitLive = { LINE, cols, fit, clean, stationName, walkMin, normalizeSubway, normalizeGbus, normalizeSbus, parseArrmsg, normalizeOdsay, routeText, legsFromText, routeSteps, alarmAt, HERE, originOf, fixOrigins, routeKeys, sameLine, seatText, missingName, slimRoute, altRoutes, routeForCar, present, encodeFrame, decodeFrame, retime, chunks, mockRows, mockRoutes };
})(globalThis);
