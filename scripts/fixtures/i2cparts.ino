#include <Wire.h>

static int16_t readAds(uint8_t mux) {
  uint16_t cfg = 0x8000 | ((uint16_t)mux << 12) | 0x0200 | 0x0100 | 0x0080;
  Wire.beginTransmission(0x48);
  Wire.write(0x01); Wire.write(cfg >> 8); Wire.write(cfg & 0xff);
  Wire.endTransmission();
  delay(10);
  Wire.beginTransmission(0x48); Wire.write(0x00); Wire.endTransmission();
  Wire.requestFrom(0x48, 2);
  return (int16_t)((Wire.read() << 8) | Wire.read());
}

static void clockLine(const char *tag) {
  Wire.beginTransmission(0x68); Wire.write(0x00); Wire.endTransmission();
  Wire.requestFrom(0x68, 3);
  uint8_t ss = Wire.read(), mm = Wire.read(), hh = Wire.read();
  Serial.print(tag); Serial.print(' ');
  if (hh < 16) Serial.print('0'); Serial.print(hh, HEX); Serial.print(':');
  if (mm < 16) Serial.print('0'); Serial.print(mm, HEX); Serial.print(':');
  if (ss < 16) Serial.print('0'); Serial.println(ss, HEX);
}

void setup() {
  Wire.begin();
  Serial.begin(9600);
  delay(50);
  clockLine("RTC");
  Serial.print("A0="); Serial.println(readAds(4));
  Serial.print("A2="); Serial.println(readAds(6));
}
void loop() { delay(1000); clockLine("T"); }
