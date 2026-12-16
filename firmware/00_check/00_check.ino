// 0단계 · 보드가 PC에 인식되는지, 화면과 단추가 살아 있는지 확인하기
// 시리얼 모니터(115200)에 2초마다 칩 이름, 찾은 화면의 선 번호, BOOT 단추 상태가 뜬다.
// Heltec WiFi Kit 32 V3 (하얀 0.96인치 화면 보드): 보드 종류 "Heltec WiFi Kit 32(V3)"
// 다른 0.96인치 ESP32 보드: 보드 종류 "ESP32 Dev Module"
// 보라색 0.42인치 보드: 보드 종류 "ESP32C3 Dev Module" · USB CDC On Boot "Enabled"
// SCREEN OK 줄의 SDA·SCL·RESET 번호(-1 은 없음)를 다음 단계 코드의 화면 줄에 쓴다.
#include <Wire.h>

#if CONFIG_IDF_TARGET_ESP32C3
const int BUTTON = 9;
const int PINS[][3] = {{5, 6, -1}};
#elif CONFIG_IDF_TARGET_ESP32S3
const int BUTTON = 0;                       // Heltec 은 PRG 라고 적혀 있다
const int PINS[][3] = {{17, 18, 21}};
const int SCREEN_POWER = 36;                // LOW 로 해야 화면에 전기가 들어간다
#else
const int BUTTON = 0;
const int PINS[][3] = {{5, 4, -1}, {4, 15, 16}, {21, 22, -1}};
#endif

void findScreen() {
  bool found = false;
  for (auto &p : PINS) {
    if (p[2] >= 0) {
      pinMode(p[2], OUTPUT);
      digitalWrite(p[2], LOW);
      delay(50);
      digitalWrite(p[2], HIGH);
      delay(50);
    }
    Wire.begin(p[0], p[1]);
    for (int a = 0x3C; a <= 0x3D; a++) {
      Wire.beginTransmission(a);
      if (Wire.endTransmission() == 0) {
        found = true;
        Serial.printf("SCREEN OK  SDA=%d SCL=%d RESET=%d\n", p[0], p[1], p[2]);
      }
    }
    Wire.end();
  }
  if (!found) Serial.println("SCREEN NOT FOUND");
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
#if CONFIG_IDF_TARGET_ESP32S3
  pinMode(SCREEN_POWER, OUTPUT);
  digitalWrite(SCREEN_POWER, LOW);
  delay(100);
#endif
}

void loop() {
  Serial.printf("HELLO  chip=%s\n", ESP.getChipModel());
  findScreen();
  Serial.println(digitalRead(BUTTON) == LOW ? "BUTTON PRESSED" : "button -");
  delay(2000);
}
