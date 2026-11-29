#pragma once
#include "Stream.h"
class HardwareSerial : public Stream {
public:
  void begin(unsigned long baud, uint32_t config = 0, int8_t rx = -1, int8_t tx = -1) { (void)baud; (void)config; (void)rx; (void)tx; }
  void end() {}
  int available() override;
  int read() override;
  int peek() override;
  size_t write(uint8_t c) override;
  size_t write(const uint8_t *b, size_t n) override;
  using Print::write;
  operator bool() const { return true; }
};
extern HardwareSerial Serial;
