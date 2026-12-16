// 6단계 · 단추를 누르면 얼굴, LED, 부저가 함께 반응하기
// 보드: Heltec WiFi Kit 32 V3 (0.96인치 화면 128×64 점) · Arduino IDE 보드 종류 "Heltec WiFi Kit 32(V3)"
//       다른 0.96인치 ESP32 보드는 보드 종류 "ESP32 Dev Module"
// 라이브러리: U8g2 · 와이파이와 블루투스는 쓰지 않는다.
//
// 부품 없이도 된다: 보드의 PRG(다른 보드는 BOOT) 단추로 반응하고, Heltec 은 보드에 붙은 하얀 LED 도 함께 켜진다.
//
// 부품 잇는 법 (USB 를 뽑고 잇는다. 5V 핀은 쓰지 않는다)      Heltec V3   다른 보드
//   누름 단추: 핀 ─ 단추 ─ GND                                   7번        25번
//   LED      : 핀 ─ 저항 220~330Ω ─ LED 긴 다리, 짧은 다리 ─ GND   6번        26번
//   부저     : 핀 ─ 저항 220~330Ω ─ 부저 + , 부저 - ─ GND          5번        13번
//
// 움직임: 자는 중 → 누르면 깨어나 하트 눈 → 웃음 → 놀람 순서로 반응 → 두리번 → 20초 동안 안 누르면 다시 잔다.
//         2초 안에 5번 누르면 당황해서 땀을 흘린다.
#include <U8g2lib.h>
#include <Wire.h>

#if CONFIG_IDF_TARGET_ESP32S3
// Heltec WiFi Kit 32 V3: 화면 선이 정해져 있어 고칠 것이 없다. 36번을 LOW 로 해야 화면에 전기가 들어간다.
const int SCREEN_POWER = 36;
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, 21, 18, 17);               // SDA=17 SCL=18 RESET=21
#else
// 00_check 에서 나온 SCREEN OK 줄에 맞는 한 줄만 남기고 나머지는 앞에 // 를 붙인다.
const int SCREEN_POWER = -1;
U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 4, 5);      // SDA=5 SCL=4 RESET=-1
// U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, 16, 15, 4);             // SDA=4 SCL=15 RESET=16
// U8G2_SSD1306_128X64_NONAME_F_HW_I2C oled(U8G2_R0, U8X8_PIN_NONE, 22, 21); // SDA=21 SCL=22 RESET=-1
#endif

const int BOOT_BUTTON = 0;         // 보드에 붙은 단추 (Heltec 은 PRG)
#if CONFIG_IDF_TARGET_ESP32S3
const int TOUCH_BUTTON = 7;        // 키트의 누름 단추
const int LED_PIN = 6;
const int BUZZER = 5;
const int BOARD_LED = 35;          // Heltec 보드에 붙은 하얀 LED
#else
const int TOUCH_BUTTON = 25;       // 키트의 누름 단추
const int LED_PIN = 26;
const int BUZZER = 13;
const int BOARD_LED = -1;
#endif

const unsigned long WAKE_MS = 900;       // 깨어나는 얼굴을 보여 주는 시간
const unsigned long REACT_MS = 3500;     // 반응하는 얼굴을 보여 주는 시간
const unsigned long SLEEP_MS = 20000;    // 이만큼 안 누르면 잔다

// drawFace 의 표정 번호
const int SLEEP = 0, AWAKE = 1, SMILE = 2, LOOK = 3, WOW = 4, HURRY = 5, LOVE = 7;
const char *NAMES[] = {"SLEEP", "AWAKE", "SMILE", "LOOK", "WOW", "HURRY", "MISSED", "LOVE"};
const int REACTIONS[] = {LOVE, SMILE, WOW};

int face = SLEEP;
unsigned long faceStart = 0;       // 이 표정이 시작된 때
unsigned long lastTouch = 0;       // 마지막으로 누른 때
int nextFace = SLEEP;              // 깨어난 다음 보여 줄 표정
int reactionNo = 0;
int quickCount = 0;                // 빠르게 이어서 누른 횟수
unsigned long quickStart = 0;

// ===== 그리는 도구 =====
const int EYE_L = 42;                 // 왼쪽 눈 가운데
const int EYE_R = 86;                 // 오른쪽 눈 가운데
const int EYE_Y = 26;                 // 눈 높이 가운데
const int LOOK_X[] = {-6, -6, 0, 6, 6, 0};   // 두리번거릴 때 눈동자 자리

int idiv(int a, int b) { return a / b; }

// -size 에서 size 까지 오르내리는 값. period 는 한 번 오르내리는 시간(1000분의 1초)
int wave(unsigned long t, int period, int size) {
  int p = t % period;
  int half = idiv(period, 2);
  int up = p < half ? p : period - p;
  return idiv(up * size * 2, half) - size;
}

// 눈을 깜빡이는 순간이면 참
bool blinking(unsigned long t) { return t % 4000 > 3840; }

// 굵은 곡선. depth 가 양수면 가운데가 아래로(웃는 입), 음수면 위로(웃는 눈) 휜다
void curve(int cx, int cy, int half, int depth, int r) {
  for (int x = -half; x <= half; x++) {
    oled.drawDisc(cx + x, cy + depth - idiv(depth * x * x, half * half), r);
  }
}

void thickLine(int x0, int y0, int x1, int y1) {
  for (int i = -1; i <= 1; i++) {
    oled.drawLine(x0, y0 + i, x1, y1 + i);
    oled.drawLine(x0 + i, y0, x1 + i, y1);
  }
}

// 가운데를 기준으로 그리는 둥근 네모 눈. 높이가 낮으면 감은 눈이 된다
void boxEye(int cx, int w, int h, int r) {
  int x = cx - idiv(w, 2);
  int y = EYE_Y - idiv(h, 2);
  if (h < 2 * r + 2) oled.drawBox(x, y, w, h);
  else oled.drawRBox(x, y, w, h, r);
}

void ring(int cx, int cy, int outer, int inner) {
  oled.drawDisc(cx, cy, outer);
  oled.setDrawColor(0);
  oled.drawDisc(cx, cy, inner);
  oled.setDrawColor(1);
}

void letterZ(int x, int y, int s) {
  oled.drawHLine(x, y, s + 1);
  oled.drawLine(x + s, y, x, y + s);
  oled.drawHLine(x, y + s, s + 1);
}

void heart(int cx, int cy, int r) {
  oled.drawDisc(cx - r, cy - r, r);
  oled.drawDisc(cx + r, cy - r, r);
  oled.drawTriangle(cx - 2 * r, cy - r + 2, cx + 2 * r + 1, cy - r + 2, cx, cy + 2 * r - 1);
}

// ===== 표정 8가지. t 는 이 표정이 시작된 뒤 흐른 시간 =====
void faceSleep(unsigned long t) {          // 숨 쉬듯 오르내리고 Z 가 하나씩 늘어난다
  int b = wave(t, 3000, 1);
  curve(EYE_L, 27 + b, 10, 5, 1);
  curve(EYE_R, 27 + b, 10, 5, 1);
  oled.drawBox(60, 47 + b, 8, 2);
  int n = idiv(t % 3200, 800);
  if (n > 0) letterZ(102, 18, 5);
  if (n > 1) letterZ(110, 9, 6);
  if (n > 2) letterZ(119, 1, 7);
}

void faceAwake(unsigned long t) {          // 눈이 스르르 떠지고 가끔 깜빡인다
  int h = t < 300 ? 3 + idiv(t * 27, 300) : 30;
  if (blinking(t)) h = 3;
  boxEye(EYE_L, 16, h, 5);
  boxEye(EYE_R, 16, h, 5);
  ring(64, 51, 4, 2);
}

void faceSmile(unsigned long t) {          // 통통 튀며 웃는다
  int b = wave(t, 700, 2);
  curve(EYE_L, 32 + b, 11, -11, 2);
  curve(EYE_R, 32 + b, 11, -11, 2);
  curve(64, 43 + b, 11, 7, 1);
}

void faceLook(unsigned long t) {           // 눈동자가 왼쪽 오른쪽으로 움직인다
  int h = blinking(t) ? 3 : 30;
  boxEye(EYE_L, 28, h, 8);
  boxEye(EYE_R, 28, h, 8);
  if (h > 3) {
    int dx = LOOK_X[idiv(t % 4800, 800)];
    oled.setDrawColor(0);
    oled.drawDisc(EYE_L + dx, EYE_Y, 6);
    oled.drawDisc(EYE_R + dx, EYE_Y, 6);
    oled.setDrawColor(1);
    oled.drawDisc(EYE_L + dx + 2, EYE_Y - 2, 1);
    oled.drawDisc(EYE_R + dx + 2, EYE_Y - 2, 1);
  }
  oled.drawBox(58, 51, 12, 2);
}

void faceWow(unsigned long t) {            // 눈이 커지고 입이 벌어진다
  int r = t < 200 ? 8 + idiv(t * 6, 200) : 14;
  int b = wave(t, 900, 1);
  ring(EYE_L, EYE_Y, r, r - 3);
  ring(EYE_R, EYE_Y, r, r - 3);
  oled.drawDisc(EYE_L, EYE_Y, 4 + b);
  oled.drawDisc(EYE_R, EYE_Y, 4 + b);
  ring(64, 54, 6, 4);
}

void faceHurry(unsigned long t) {          // 몸을 떨고 땀이 흘러내린다
  int s = wave(t, 160, 1);
  thickLine(EYE_L - 8 + s, EYE_Y - 9, EYE_L + 8 + s, EYE_Y);
  thickLine(EYE_L + 8 + s, EYE_Y, EYE_L - 8 + s, EYE_Y + 9);
  thickLine(EYE_R + 8 + s, EYE_Y - 9, EYE_R - 8 + s, EYE_Y);
  thickLine(EYE_R - 8 + s, EYE_Y, EYE_R + 8 + s, EYE_Y + 9);
  for (int i = 0; i < 4; i++) {            // 물결 입
    int x = 52 + i * 6 + s;
    int up = i % 2 == 0 ? 4 : 0;
    thickLine(x, 48 + up, x + 6, 52 - up);
  }
  int y = 8 + idiv(t % 1200, 60);          // 땀방울
  oled.drawTriangle(114, y - 7, 110, y + 1, 119, y + 1);
  oled.drawDisc(114, y + 2, 4);
}

void faceMissed(unsigned long t) {         // 고개를 떨구고 시무룩하다
  int d = t < 600 ? idiv(t * 4, 600) : 4;
  int y = EYE_Y - 2 + d;
  thickLine(EYE_L - 8, y - 8, EYE_L + 8, y + 8);
  thickLine(EYE_L + 8, y - 8, EYE_L - 8, y + 8);
  thickLine(EYE_R - 8, y - 8, EYE_R + 8, y + 8);
  thickLine(EYE_R + 8, y - 8, EYE_R - 8, y + 8);
  curve(64, 54 + idiv(d, 2), 10, -6, 1);
}

void faceLove(unsigned long t) {           // 하트가 두근거린다
  int r = t % 900 < 220 ? 7 : 6;
  heart(EYE_L, EYE_Y, r);
  heart(EYE_R, EYE_Y, r);
  curve(64, 47, 9, 6, 1);
}

void drawFace(int which, unsigned long t) {
  if (which == 0) faceSleep(t);
  else if (which == 1) faceAwake(t);
  else if (which == 2) faceSmile(t);
  else if (which == 3) faceLook(t);
  else if (which == 4) faceWow(t);
  else if (which == 5) faceHurry(t);
  else if (which == 6) faceMissed(t);
  else faceLove(t);
}

// ===== 소리와 불빛 =====
// 소리는 차례대로 쌓여 뒤에서 울리므로 얼굴이 멈추지 않는다.
void beep(int hz, int ms) { tone(BUZZER, hz, ms); }

void playSound(int which) {
  if (which == AWAKE) { beep(660, 70); beep(880, 90); }
  else if (which == LOVE) { beep(880, 90); beep(1109, 90); beep(1319, 160); }
  else if (which == SMILE) { beep(988, 80); beep(1319, 140); }
  else if (which == WOW) { beep(523, 60); beep(1568, 200); }
  else if (which == HURRY) { for (int i = 0; i < 4; i++) { beep(1760, 50); beep(1397, 50); } }
  else if (which == SLEEP) { beep(660, 120); beep(440, 200); }
}

void setLed(bool on) {
  digitalWrite(LED_PIN, on ? HIGH : LOW);
  if (BOARD_LED >= 0) digitalWrite(BOARD_LED, on ? HIGH : LOW);
}

bool ledOn(int which, unsigned long t) {
  if (which == LOVE) return t % 900 < 220;      // 하트가 커질 때 함께 켜진다
  if (which == SMILE) return true;
  if (which == WOW) return t < 1200 && t % 200 < 100;
  if (which == HURRY) return t % 160 < 80;
  return false;
}

// ===== 반응 =====
void showFace(int which) {
  face = which;
  faceStart = millis();
  Serial.printf("FACE %s\n", NAMES[face]);
  playSound(face);
}

void touched(const char *from) {
  unsigned long now = millis();
  Serial.printf("TOUCH %s\n", from);
  if (now - quickStart > 2000) { quickStart = now; quickCount = 0; }
  quickCount++;
  lastTouch = now;

  if (quickCount >= 5) {
    quickCount = 0;
    showFace(HURRY);
    return;
  }
  int reaction = REACTIONS[reactionNo];
  if (face == SLEEP) {                     // 자고 있었으면 깨어난 다음에 반응한다
    nextFace = reaction;
    showFace(AWAKE);
  } else if (face == AWAKE) {
    return;                                // 깨어나는 중이면 하던 것을 마친다
  } else {
    showFace(reaction);
  }
  reactionNo = (reactionNo + 1) % 3;
}

void updateFace() {
  unsigned long t = millis() - faceStart;
  if (face == AWAKE && t > WAKE_MS) showFace(nextFace);
  else if ((face == LOVE || face == SMILE || face == WOW || face == HURRY) && t > REACT_MS) showFace(LOOK);
  else if (face == LOOK && millis() - lastTouch > SLEEP_MS) showFace(SLEEP);
}

// 단추 하나를 살핀다. 눌린 순간에 한 번만 참. 떨리며 생기는 짧은 신호는 버린다
struct Button {
  int pin;
  bool down;
  unsigned long changedAt;
  bool pressed() {
    bool now = digitalRead(pin) == LOW;
    if (now == down || millis() - changedAt < 40) return false;
    down = now;
    changedAt = millis();
    return down;
  }
};
Button boot = {BOOT_BUTTON, false, 0};
Button touch = {TOUCH_BUTTON, false, 0};

void setup() {
  Serial.begin(115200);
  pinMode(BOOT_BUTTON, INPUT_PULLUP);
  pinMode(TOUCH_BUTTON, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  if (BOARD_LED >= 0) pinMode(BOARD_LED, OUTPUT);
  if (SCREEN_POWER >= 0) {
    pinMode(SCREEN_POWER, OUTPUT);
    digitalWrite(SCREEN_POWER, LOW);
    delay(100);
  }
  oled.begin();

  // 켜질 때 LED 와 부저를 한 번씩 시험한다
  Serial.println("TEST LED + BUZZER");
  setLed(true);
  beep(880, 150);
  delay(600);
  setLed(false);
  showFace(SLEEP);
}

void loop() {
  if (boot.pressed()) touched("BOOT");
  if (touch.pressed()) touched("BUTTON");
  updateFace();

  unsigned long t = millis() - faceStart;
  setLed(ledOn(face, t));
  oled.clearBuffer();
  drawFace(face, t);
  oled.sendBuffer();
  delay(20);
}
