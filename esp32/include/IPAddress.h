#pragma once
#include "Arduino.h"
class IPAddress : public Printable {
public:
  IPAddress(uint8_t a = 0, uint8_t b = 0, uint8_t c = 0, uint8_t d = 0) { o[0] = a; o[1] = b; o[2] = c; o[3] = d; }
  uint8_t operator[](int i) const { return o[i]; }
  String toString() const { char b[16]; snprintf(b, sizeof b, "%u.%u.%u.%u", o[0], o[1], o[2], o[3]); return String(b); }
  size_t printTo(Print &p) const override { return p.print(toString()); }
private:
  uint8_t o[4];
};
