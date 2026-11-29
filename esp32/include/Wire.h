// I2C master on the simulated bus (default SDA = GPIO21, SCL = GPIO22).
#pragma once
#include "Arduino.h"
class TwoWire : public Stream {
public:
  bool begin(int sda = -1, int scl = -1, uint32_t frequency = 0) { (void)sda; (void)scl; (void)frequency; return true; }
  bool end() { return true; }
  void setClock(uint32_t) {}
  void beginTransmission(uint8_t address) { addr = address; txLen = 0; }
  void beginTransmission(int address) { beginTransmission((uint8_t)address); }
  uint8_t endTransmission(bool sendStop = true);
  uint8_t requestFrom(uint8_t address, uint8_t quantity, bool sendStop = true);
  uint8_t requestFrom(int address, int quantity) { return requestFrom((uint8_t)address, (uint8_t)quantity, true); }
  uint8_t requestFrom(uint8_t address, size_t quantity, bool sendStop) { return requestFrom(address, (uint8_t)quantity, sendStop); }
  size_t write(uint8_t v) override { if (txLen >= sizeof tx) return 0; tx[txLen++] = v; return 1; }
  size_t write(const uint8_t *d, size_t n) override { size_t k = 0; while (k < n && write(d[k])) k++; return k; }
  using Print::write;
  int available() override { return rxLen - rxPos; }
  int read() override { return rxPos < rxLen ? rx[rxPos++] : -1; }
  int peek() override { return rxPos < rxLen ? rx[rxPos] : -1; }
private:
  uint8_t addr = 0, tx[128], rx[128];
  uint8_t txLen = 0, rxLen = 0, rxPos = 0;
};
extern TwoWire Wire;
