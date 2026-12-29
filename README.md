# 버스·지하철 도착 시간 키링 · 프로토타입

> 가지 안내: `main` 에는 폰 쪽과 보드 쪽이 함께 있다. `android-apk` 는 폰 쪽만, `board-firmware` 는 보드 쪽만 담은 보기용 가지다. 두 가지는 서로의 파일을 지운 상태라 `main` 으로 합치지 않는다.

휴대폰 웹에서 출발지·도착지·도착하고 싶은 시각을 넣으면 경로를 비교하고, 고른 경로의 **출발 시각과 첫 탑승 수단**을 키링(ESP32-C3 0.42인치 OLED, 72×40 점)에 세 줄로 띄운다.

```
LEAVE 18:05     ← 이 시각에 나가면 된다
BUS 7016        ← 처음 탈 것
EST IN 12M      ← 추정값 · 출발까지 12분
```

만드는 순서와 그림 설명은 ME 저장소의 「버스·지하철 도착 시간 키링 · 만들기 가이드」에 있다.

## 바로 해 보기 (PC, 부품 없이)

Node.js 20 이상만 있으면 된다. 설치할 패키지는 없다.

```bash
npm start
```

브라우저에서 `http://localhost:8787` 을 연다. 화면 맨 위 가상 키링에 뜬 숫자 6자리를 넣어 연결하고, 경로를 찾아 **키링에 보내기**를 누른다.

키가 없으면 **가상 경로**(직접 만든 가짜 노선)로 동작한다. 실제 경로를 쓰려면 `.env.example` 을 `.env` 로 복사해 `KAKAO_REST_API_KEY` 를 채운다.

## 키가 통하는지 확인

- PC에서 카카오만 점검: `.env` 를 채운 뒤 `npm run smoke -- --kakao`
- 깃허브에서: Actions → **API 키 점검** → Run workflow → 키를 넣어 둔 Environment 이름을 입력하고 `kakao` 선택

키와 응답 원문 대신 통과 여부, 경로 건수 또는 오류 코드가 나온다. 카카오모빌리티 [대중교통 통합 길찾기](https://developers.kakaomobility.com/affiliate/publictransit/multimodal.html)는 별도 제휴 권한이 필요하다. 장소 검색과 경로 검색 결과를 각각 확인한다.

## 보드에 올리기

Arduino IDE · 보드 종류 `ESP32C3 Dev Module` · 라이브러리 `U8g2`.

| 폴더 | 하는 일 | 됐는지 확인 |
|---|---|---|
| `firmware/01_hello` | 화면에 HELLO | 글자가 보인다 |
| `firmware/02_serial_guide` | 직렬 모니터로 보낸 가상 안내를 세 줄로 그림 | `LEAVE 18:05\|BUS 7016\|EST IN 12M` 을 보내면 그대로 뜬다 |
| `firmware/03_wifi_keyring` | 와이파이로 서버에 붙어 웹에서 보낸 안내를 그림 | 보드에 뜬 숫자를 웹에 넣으면 "연결됨", 보내기를 누르면 5초 안에 뜬다 |

3단계는 `secrets.example.h` 를 `secrets.h` 로 복사해 와이파이 이름·비밀번호와 PC 서버 주소를 적는다.
보드용 코드는 이 저장소를 만든 환경에서 컴파일·실기 시험을 하지 못했다. 화면 핀(SDA=GPIO5, SCL=GPIO6)은 같은 모양 보드의 흔한 값이다.

## 실시간 도착 키링 (0.96인치 화면 · 블루투스)

와이파이·핫스폿 없이 쓴다. 폰이 인터넷에서 도착 정보를 받아 블루투스로 키링에 넘기고, 키링은 버스·전철 그림을 정류장 쪽으로 움직여 보여 준다.

```
폰 화면(/live) ──인터넷──▶ 서버(/api/live/*) ──▶ 카카오 · 서울 전철 · 경기 버스
      │
      └──블루투스──▶ 키링(firmware/04_ble_live)
```

**화면 구성** — 아래 메뉴 네 칸: 실시간(가장 빠른 차와 지금 할 일) · 구간(저장한 구간, 출발지 설정 3단계) · 알림(텔레그램, 맨 아래 키링 블루투스 연결 버튼) · 유튜브 뮤직(재간이에게 노래 알려주기). 색·간격은 Me 저장소의 「학습 사이트 화면 틀」 디자인 시스템을 따른다. 견본은 Me `01-History/2026-12-13_도착_키링_디자인_레퍼런스/`.

**PC에서 먼저 보기 (부품·키 없이)**

```bash
npm start      # http://localhost:8787/live
```

키가 없으면 가상 정보로 돈다. 「출발지 설정하기」 → 「주소 찾기」 또는 「지금 위치로 찾기」 → 타는 곳 고르기 → 노선·방향 고르기 → 「구간 저장하기」.

**보드에 올리기**

- Arduino IDE · 보드 종류 `ESP32 Dev Module` · 툴 → Partition Scheme → `Huge APP` · 라이브러리 `U8g2`
- `firmware/04_ble_live` 를 올리면 화면에 「폰에서 연결 · KRT-KEYRING」이 뜬다. BOOT 단추로 목록 → 가장 빠른 차 → 시계를 바꾼다.
- 화면이 안 켜지면 코드 위쪽의 화면 줄을 주석 처리된 다른 줄로 바꾼다(보드마다 핀이 다르다).

**인터넷에 올리기 (Cloudflare Workers)**

블루투스 연결은 https 주소에서만 된다(PC의 localhost 는 예외).

```bash
npx wrangler login
npx wrangler secret put KAKAO_REST_API_KEY
npx wrangler secret put REAL_TIME_STATION_ARRIVAL
npx wrangler secret put GYEONGGI_ARR_INFO_BY
npx wrangler secret put LIVE_PASSCODE        # 내 주소를 남이 쓰지 못하게 하는 암호
npx wrangler deploy
```

키는 명령이 물어볼 때 붙여 넣는다. 파일·코드·채팅에 적지 않는다. 올린 주소를 안드로이드 크롬에서 열고 「블루투스로 연결」 → `KRT-KEYRING`.

| 이름 | 어디서 받나 | 없으면 |
|---|---|---|
| `KAKAO_REST_API_KEY` | 카카오 개발자 사이트 (로컬 API) | 주소→좌표, 근처 전철역이 가상 값 |
| `REAL_TIME_STATION_ARRIVAL` | 서울 열린데이터광장 · 지하철 실시간 도착정보 | 전철 도착이 가상 값 |
| `GYEONGGI_ARR_INFO_BY` | 공공데이터포털 · 경기도 버스도착정보 조회, 정류소 조회 | 버스 도착·근처 정류장이 가상 값 |
| `LIVE_PASSCODE` | 내가 정한다 | 주소를 아는 누구나 내 키 한도를 쓴다 |

**되는 것과 안 되는 것**

- 전철은 수도권 실시간 도착 정보, 버스는 경기도 정류장만 된다. 서울 시내버스는 아직 없다.
- 그림 위치는 「몇 정류장 전」을 4칸으로 나눠 그린 것이다. 차량의 실제 지도 위치가 아니다.
- 안드로이드·PC 크롬에서만 블루투스가 된다. 아이폰 사파리·크롬은 안 된다.
- 폰 화면이 꺼지거나 창을 닫으면 보내기가 멈춘다. 키링은 2분 동안 새 정보가 없으면 화면을 비운다.
- 주소 찾기 창은 카카오(다음) 우편번호 서비스를 폰에서 바로 부른다. 고른 주소 한 줄만 서버로 가서 좌표가 된다. 서버는 저장하지 않는다.

**확인하지 못한 것**

- `firmware/04_ble_live` 는 컴파일·실기 시험을 하지 못했다. 화면 핀(SCL=GPIO4, SDA=GPIO5)과 BOOT 단추(GPIO0)는 같은 모양 보드의 흔한 값이다.
- ODsay 응답 항목 이름은 공식 문서대로 썼지만 실제 키로 불러 보지 못했다. 서울 버스 도착(`rtNm`, `arrmsg1`, `arrmsg2`, `adirection`)도 확인하지 못했다.
- 경기 버스 응답의 항목 이름(`routeName`, `predictTime1`, `locationNo1`, `remainSeatCnt1`, `stationId`, `stationName`, `mobileNo`, `distance`)은 공식 문서로 확인하지 못했다. 실제 키로 한 번 불러 보고 다르면 `shared/live.js` 의 `normalizeGbus`, `server/live-api.mjs` 의 정류장 부분을 고친다.
- 실제 키를 넣은 호출, Cloudflare 배포, 실제 폰의 블루투스 연결은 해 보지 못했다. 가상 정보와 가짜 응답으로만 테스트했다(`npm test`).

## 키링 얼굴 (0.96인치 화면 · 단추 · LED · 부저)

Arduino IDE · 보드 종류 `Heltec WiFi Kit 32(V3)` · 라이브러리 `U8g2`. 다른 0.96인치 ESP32 보드는 `ESP32 Dev Module` 을 고른다. `07_face_clock` 만 시각을 받으려고 와이파이(2.4GHz)를 잠깐 쓴다. 아래 순서로 하나씩 올린다.

| 폴더 | 하는 일 | 됐는지 확인 |
|---|---|---|
| `firmware/00_check` | 칩 이름, 화면 선 번호, 보드 단추(Heltec 은 PRG)를 시리얼 모니터(115200)에 보여 줌 | `HELLO chip=…` 과 `SCREEN OK …` 가 뜬다 |
| `firmware/05_faces` | 표정 8가지. PRG(BOOT) 짧게 = 다음, 1초 길게 = 저절로 넘기기 | 얼굴이 움직인다 |
| `firmware/06_touch_face` | 단추를 누르면 얼굴 · LED · 부저가 함께 반응. 부품 없이 PRG 단추와 보드의 하얀 LED 로도 된다. 20초 안 누르면 잔다 | 누르면 깨어나 하트 눈이 되고 소리가 난다 |
| `firmware/07_face_clock` | 평소에는 얼굴, 누르면 시계(8초) 뒤 다시 얼굴. 시각은 와이파이로 받고 바로 끈다. 자는 얼굴이 10초 이어지면 화면을 끄고 깊이 자며, 단추로 깨어난다(`BATTERY_SAVE`). `secrets.example.h` 를 `secrets.h` 로 복사해 와이파이를 적는다 | 누르면 폰과 같은 시각이 뜬다 |

`06_touch_face` 잇는 법 (USB 를 뽑고 잇는다. 5V 핀은 쓰지 않는다)

| 부품 | 잇는 곳 | Heltec V3 | 다른 보드 |
|---|---|---|---|
| 누름 단추 | 핀 ─ 단추 ─ GND | 7번 | 25번 |
| LED | 핀 ─ 저항 220~330Ω ─ 긴 다리, 짧은 다리 ─ GND | 6번 | 26번 |
| 부저 | 핀 ─ 저항 220~330Ω ─ +, − ─ GND | 5번 | 13번 |

2026-12-16 Heltec WiFi Kit 32 V3 실물에 `06_touch_face` 를 올려 동작을 확인했다(보드의 PRG 단추와 하얀 LED). 키트 단추 · LED · 부저를 이은 상태와 다른 보드에서는 아직 시험하지 못했다. `07_face_clock` 은 컴파일과 누르는 순서만 PC에서 확인했다.

## 출발지 → 도착지 길찾기 (ODsay)

구간 만들기: ① 출발지(주소 또는 지금 위치) → ② 도착지(주소) → ③ 경로 고르기 → ④ 시간 기준·이름 저장.

- 경로는 ODsay 대중교통 길찾기로 찾는다. 경로의 **첫 번째로 타는 차**를 실시간 도착과 잇는다.
  - 전철: 같은 노선이고 「다음 역 방면」인 열차만 (서울 실시간 도착)
  - 경기 버스: 첫 정류장 번호(ODsay `startLocalStationID`) + 노선 번호
  - 서울 버스: 정류소 고유번호(ODsay `startArsID`) + 노선 번호 (`SEOUL_ARR_INFO_BY`)
- 시간 기준: **지금 출발**(타면 몇 시 도착 예상) 또는 **도착 시각**(늦어도 몇 시에 나가야 하는지 = 도착 시각 − 경로 시간 − 여유 5분). 키링 윗줄 오른쪽에 `~08:12`처럼 뜬다.
- **자주 쓰는 곳**: 주소로 찾은 곳을 「집」「회사」처럼 남겨 두면 다음부터 버튼 하나로 고른다. 이름·주소·좌표를 이 폰의 브라우저(또는 앱) 안에만 8개까지 저장하고, 서버에는 남기지 않는다. 버튼 옆 ✕ 를 누르면 지워진다.
- **지금 위치로 시작**: 와이파이·기지국으로 먼저 받고, 300m 넘게 어긋날 수 있으면 GPS 로 한 번 더 받는다. 안 되면 권한·신호·https 중 무엇 때문인지 알려 준다.
  - 구간에는 '지금 위치' 대신 **출발한 곳의 이름**을 남긴다. 카카오 로컬 API 로 그 자리의 주소를 물어 '화산로 263'처럼 적고, 100m 넘게 어긋날 수 있으면 '화산로 263 근처'로 적는다. 주소를 못 받으면 처음 타는 곳으로 '사당역 근처'처럼 적는다. 좌표는 남기지 않는다.
  - 예전에 '지금 위치'로 저장된 구간은 앱을 열 때 '사당역 근처'처럼 바뀐다. 그때의 좌표가 없어 주소로는 바꾸지 못한다.
- **오는 차 누르기**: 실시간 화면의 차를 누르면 남은 시간과 그 차로 가는 길을 보여 준다. 다른 차의 길은 구간을 만들 때 함께 찾은 경로에서 고르므로, 예전에 만든 구간은 새로 만들어야 나온다.
- 경로를 못 찾으면 ③에서 「출발지 근처 정류장에서 고르기」로 바로 고를 수 있다.
- 열쇠가 없으면 가상 경로로 돈다. 걷는 시간은 직선거리 ÷ 분당 67m 어림값이다.
- ODsay 키는 **서버 IP 를 등록한 서버용 키**여야 한다. Cloudflare 는 나가는 IP 가 바뀌어서 막힐 수 있어, 호스팅어 VPS 에 올리는 쪽을 쓴다.

## 호스팅어(VPS)에 올리기

IP 가 고정된 내 서버에서 돌린다. 알림 계획은 서버의 `data/alerts.json` 에 남고, 1분마다 텔레그램 알림을 살핀다.

```bash
# 1) VPS 에 접속해서 소스 받기
git clone https://github.com/feed-mina/zegan-alerts.git && cd zegan-alerts
cp .env.example .env && nano .env       # 열쇠·암호·텔레그램 값과 DOMAIN, TRAEFIK_* 를 채운다
mkdir -p data && chown 1000:1000 data   # 컨테이너가 알림 파일을 쓸 수 있게

# 2) 이미 돌고 있는 Traefik 의 이름 확인 (헤르메스 컨테이너의 설정을 보고 똑같이 적는다)
docker inspect <헤르메스 컨테이너> --format '{{json .Config.Labels}}' | tr ',' '\n' | grep traefik
#    entrypoints → TRAEFIK_ENTRYPOINT, certresolver → TRAEFIK_CERTRESOLVER
#    DOMAIN 은 헤르메스 주소의 앞 이름만 바꾼다: 예) zegan-alerts.srv2260120.hstgr.cloud
#    호스팅어 기본 Traefik 은 host 네트워크라 TRAEFIK_NETWORK 는 비워 둔다.
#    (Traefik 이 따로 만든 네트워크에 있으면 TRAEFIK_NETWORK 를 적고 -f docker-compose.network.yml 을 더한다)

# 3) 올리기 · 고친 뒤 다시 올리기
docker compose up -d --build
git pull && docker compose up -d --build
docker compose logs -f --tail 50        # 오류 사유만 찍히고 주소·좌표·열쇠는 안 찍힌다
```

- ODsay 에 등록할 IP: VPS 에서 `curl -4 ifconfig.me`
- 블루투스 연결은 https 에서만 되므로 Traefik 이 인증서를 붙인 주소(`https://DOMAIN`)로 연다.
- Cloudflare 배포(`wrangler.toml`)는 그대로 두어도 되지만, 길찾기는 서버 IP 문제로 막힐 수 있다.

## 화면을 꺼도 쓰기 (안드로이드 앱 · 스스로 초 세기 · 텔레그램 알림)

웹 화면은 폰 화면이 켜져 있을 때만 키링에 보낸다. 세 가지로 보완한다.

**1. 안드로이드 앱 (Capacitor)** — 같은 화면을 앱으로 감싸고, 블루투스와 「알림 유지」만 앱 부품으로 바꾼다. Node.js 22 이상, Android Studio 2025.2.1 이상.

```bash
npm install
KRT_API_URL=https://내주소.workers.dev npm run app:build   # 화면 묶기 + 창구 주소 넣기(열쇠는 안 들어간다)
npx cap add android
npm run app:setup        # 알림 유지에 필요한 권한·등록·작은 그림을 android/ 에 넣는다
npx cap sync android
npx cap open android     # Android Studio 에서 APK 만들기 → 폰에 설치
```

화면을 고친 뒤에는 `KRT_API_URL=… npm run app:sync` 후 APK 를 다시 만든다. `android/` 폴더는 깃허브에 올리지 않는다(위 명령으로 다시 만든다).

**2. 키링이 스스로 초 세기** — 폰이 남은 초를 같이 보내고(`T|걷는 분|초|초|초`), 키링이 소식이 없는 동안에도 남은 시간과 한마디를 스스로 줄여 그린다. 폰 소식이 5분 끊기면 화면을 비운다. `firmware/04_ble_live` 를 다시 올려야 한다. 차 그림의 위치는 폰 소식이 와야 바뀐다.

**3. '지금 출발' 텔레그램 알림** — Cloudflare 가 1분마다 도착 정보를 보고, 걸어갈 시간에 맞는 차가 오면 한 번 보낸다. 폰 화면·앱이 꺼져 있어도 온다.

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN   # 텔레그램 @BotFather 에서 받은 봇 열쇠
npx wrangler secret put TELEGRAM_CHAT_ID     # 내 대화방 번호(숫자)
npx wrangler deploy                          # 알림 계획을 둘 작은 저장소(KV)가 자동으로 만들어진다
```

- `/live` 맨 아래 「나갈 시간 알림」에서 지금 구간, 요일, 시간대를 정해 켠다. 「시험 보내기」로 확인한다.
- 켜지는 조건: 암호(`LIVE_PASSCODE`) + 텔레그램 값 두 개 + 저장소. 암호 없이 열린 주소에서는 남이 알림을 바꿀 수 있어 켜지지 않는다.
- 구간 4개, 한 구간에 120분까지. 60분짜리 하나면 하루 60번 도착 정보를 받는다(서울 전철 키의 하루 한도 안).
- 저장소에 남는 것: 타는 곳 이름·번호, 노선, 걷는 시간, 요일·시간대, 「방금 보냈음」 표시. 주소·좌표는 없다.
- 실제 키가 없는 수단(가상 정보)으로는 알리지 않는다.

**확인하지 못한 것**

- APK 만들기, 실제 폰에서의 블루투스 부품·알림, 앱 안의 「지금 위치로」와 주소 찾기 창.
- 화면을 끈 뒤 앱 속 5초 시계가 얼마나 느려지는지. 느려져도 2번이 화면을 이어 준다.
- 스스로 초 세기를 넣은 보드 코드의 컴파일·실기.
- 실제 텔레그램 보내기, Cloudflare 의 1분 실행과 저장소 자동 만들기(wrangler 4.45 이상의 베타 기능). 안 만들어지면 `npx wrangler kv namespace create ALERTS` 로 만들고 나온 id 를 `wrangler.toml` 에 더한다.

## K10 펫 가사 화면 (zegan-pat 과 함께)

재간이(K10 펫) 가사 화면이 이 서버에서 "지금 노래"와 가사를 받아 간다. 암호(`LIVE_PASSCODE`)를 정했으면 `x-live-pass` 머리말이 같아야 한다.

| 주소 | 누가 부르나 | 하는 일 |
|---|---|---|
| `POST /api/pet/now` | 안드로이드 앱(유튜브 뮤직) 또는 시험용 PC | 지금 트는 곡을 알린다 `{ title, artist, album, durationSec, posMs, playing }`. 곡 이름이 비면 "노래 없음" |
| `GET /api/pet/music?have=<곡 id>` | 재간이 | 지금 노래와 가사 `{ id, title, artist, kind, posMs, playing, lines }`. `kind` 는 `sync`(박자 가사) · `plain`(글 가사) · `none` |
| `POST /api/pet/recognize` | 재간이 | 녹음 파일을 보내면 곡을 맞혀 가사와 함께 돌려준다. `.env` 에 `AUDD_API_TOKEN` 이 있어야 한다 (없으면 503) |

PC에서 시험하기 (폰 앱이 없어도 재간이에 가사가 뜨는지 본다):

```bash
curl -X POST https://내주소/api/pet/now -H 'content-type: application/json' -H 'x-live-pass: 암호' \
  -d '{"title":"곡 이름","artist":"가수","durationSec":200,"posMs":0,"playing":true}'
curl https://내주소/api/pet/music -H 'x-live-pass: 암호'
```

- 가사는 공개 가사 창고 LRCLIB(lrclib.net)에서 찾는다. 열쇠가 필요 없다. 같은 곡은 메모리에 두고 다시 묻지 않는다.
- 노래 맞히기는 AudD(audd.io)를 쓴다. 가입하면 300번 무료다. 열쇠는 `.env` 의 `AUDD_API_TOKEN` 에만 적는다.
- 곡 이름·가사·녹음은 메모리에만 두고 로그나 파일에 남기지 않는다. 서버를 다시 켜면 "지금 노래"는 비워진다.
- 실제 LRCLIB·AudD 를 불러 본 적은 없다. 주고받는 모양은 공식 설명을 읽고 맞췄고, 흉내 낸 응답으로만 시험했다.

### 유튜브 뮤직 → 재간이 (안드로이드 앱)

유튜브 뮤직에는 지금 트는 곡을 밖으로 알려 주는 공식 방법이 없다. 그래서 안드로이드의 **알림 접근** 권한으로 "지금 재생 중" 정보(곡 이름·가수·앨범·길이·재생 위치)를 읽어 `/api/pet/now` 로 보낸다. 재간이는 지금처럼 서버에서 가사를 받아 간다.

```
유튜브 뮤직 ─(알림 접근)─▶ Zegan 앱 ─https─▶ 서버 /api/pet/now ◀─ 재간이 /api/pet/music
```

- 부품: `app/java/ZeganMusicListener.java`(읽고 보내기), `app/java/ZeganMusicPlugin.java`(화면과 잇는 다리). `npm run app:setup` 이 `android/` 에 넣고 등록한다.
- 화면: 아래 메뉴 「유튜브 뮤직」 칸. 알림 접근 허용 → 「켜기」. 버튼은 앱에서만 보인다(웹에서는 안내 문장만).
- 보내는 때: 곡이 바뀔 때, 멈춤·다시 재생, 넘겨 들을 때(3초 넘게 차이), 재생 중 2분마다. 유튜브 뮤직이 꺼지거나 기능을 끄면 "노래 없음"을 보낸다.
- 앱을 서버 주소(`KRT_API_URL`)로 만들 때 재간이의 `ZEGAN_URL` 과 **같은 주소**여야 한다. Cloudflare 주소에는 `/api/pet/*` 이 없다.
- 접속 암호는 화면에 넣은 `LIVE_PASSCODE` 를 앱 전용 저장소에 두고 `x-live-pass` 로 보낸다. 곡 이름은 로그에 찍지 않는다.
- Android Studio 없이 만들기: Actions → **안드로이드 앱 만들기** → Run workflow → 끝나면 Artifacts 의 `zegan-apk` 를 받는다.
- 아이폰은 안 된다(다른 앱의 재생 정보를 읽을 길이 없다). 제조사 배터리 절약이 앱을 멈추면 보내기도 멈춘다.
- 안드로이드 13 이상에서 파일로 설치한 앱은 알림 접근이 회색으로 막힐 수 있다: 설정 → 애플리케이션 → Zegan → 오른쪽 위 ⋮ → 「제한된 설정 허용」.
- 실제 폰·실제 유튜브 뮤직으로는 돌려 보지 못했다. 안드로이드 부품을 흉내 낸 자바 시험(보내는 때 15가지)과 화면 시험으로만 확인했다. 광고가 나올 때 무엇이 읽히는지도 모른다.

## 구성

```
web/app.html        휴대폰 화면 + 가상 키링
web/live.html       실시간 도착 화면 + 블루투스 보내기
shared/live.js      도착 정보 정리 · 키링에 보낼 글 만들기
server/live-api.mjs 실시간 도착 API (PC 서버와 Cloudflare 가 같이 씀)
worker/index.mjs    Cloudflare Workers 용 입구
server/alert.mjs    '지금 출발' 텔레그램 알림(1분마다 살피기)
server/file-store.mjs  알림 계획 파일 저장소(VPS 용, Cloudflare KV 대신)
Dockerfile · docker-compose.yml  호스팅어 VPS 에 올리기
app/native.js       안드로이드 앱에서만 쓰는 블루투스·알림 유지·유튜브 뮤직 다리
app/java/           안드로이드 앱에 넣는 자바 부품(유튜브 뮤직 → 재간이)
shared/core.js      시간 계산 · 가상 경로 · 키링 연결(웹과 서버가 같이 씀)
server/index.mjs    웹과 API를 내는 서버
server/kakao.mjs    카카오맵 호출
scripts/smoke.mjs   키 점검
firmware/           보드용 코드
test/               계산·연결 테스트 (npm test)
```

## 지키는 것

- 키는 서버(`.env`, 깃허브 Secrets)에만 둔다. 화면·보드·깃허브 코드에 적지 않는다.
- 주소·좌표·공급사 응답은 로그와 파일에 남기지 않는다. 안내는 메모리에만 있고 끝내면 지운다.
- 키링에는 출발 시각·첫 수단·만료 시각만 보낸다. 주소와 좌표는 보내지 않는다.
- 모르는 숫자, 5분이 지난 숫자로는 연결되지 않는다.

## 아직 안 한 것

- 시간표 기준 역산
- 서울 시내버스, 아이폰 앱
- 받기·보내기를 통째로 안드로이드 쪽에서 하기(화면을 끄면 아예 끊기는 폰일 때)
- 배터리와 케이스
