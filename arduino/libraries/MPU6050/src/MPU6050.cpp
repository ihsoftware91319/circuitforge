// MPU-6050 driver (ProtoSim IoT, MIT).
#include "MPU6050.h"

void MPU6050::write8(uint8_t reg, uint8_t v) { Wire.beginTransmission(addr); Wire.write(reg); Wire.write(v); Wire.endTransmission(); }
uint8_t MPU6050::read8(uint8_t reg) {
  Wire.beginTransmission(addr); Wire.write(reg); Wire.endTransmission(false);
  Wire.requestFrom(addr, (uint8_t)1);
  return Wire.available() ? Wire.read() : 0;
}
void MPU6050::readWords(uint8_t reg, int16_t *out, uint8_t n) {
  Wire.beginTransmission(addr); Wire.write(reg); Wire.endTransmission(false);
  Wire.requestFrom(addr, (uint8_t)(n * 2));
  for (uint8_t i = 0; i < n; i++) { int16_t hi = Wire.read(); out[i] = (hi << 8) | (uint8_t)Wire.read(); }
}
void MPU6050::initialize() {
  Wire.begin();
  write8(0x6B, 0x01);                         // wake up, clock = PLL with X gyro
  setFullScaleGyroRange(MPU6050_GYRO_FS_250);
  setFullScaleAccelRange(MPU6050_ACCEL_FS_2);
}
uint8_t MPU6050::getDeviceID() { return (read8(0x75) >> 1) & 0x3F; }
bool MPU6050::testConnection() { return getDeviceID() == 0x34; }
void MPU6050::setSleepEnabled(bool on) { uint8_t v = read8(0x6B); write8(0x6B, on ? (v | 0x40) : (v & ~0x40)); }
void MPU6050::setFullScaleAccelRange(uint8_t r) { write8(0x1C, (r & 3) << 3); }
void MPU6050::setFullScaleGyroRange(uint8_t r) { write8(0x1B, (r & 3) << 3); }
void MPU6050::getMotion6(int16_t *ax, int16_t *ay, int16_t *az, int16_t *gx, int16_t *gy, int16_t *gz) {
  int16_t w[7]; readWords(0x3B, w, 7);
  *ax = w[0]; *ay = w[1]; *az = w[2]; *gx = w[4]; *gy = w[5]; *gz = w[6];
}
void MPU6050::getAcceleration(int16_t *x, int16_t *y, int16_t *z) { int16_t w[3]; readWords(0x3B, w, 3); *x = w[0]; *y = w[1]; *z = w[2]; }
void MPU6050::getRotation(int16_t *x, int16_t *y, int16_t *z) { int16_t w[3]; readWords(0x43, w, 3); *x = w[0]; *y = w[1]; *z = w[2]; }
int16_t MPU6050::getTemperature() { int16_t t; readWords(0x41, &t, 1); return t; }
