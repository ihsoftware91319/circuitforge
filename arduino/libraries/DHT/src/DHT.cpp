// DHT11/DHT22-compatible driver (ProtoSim IoT, MIT).
// Bits are decoded by comparing the length of each high pulse with the 50 us low gap before it,
// counted in loop iterations, so the result does not depend on micros() while interrupts are off.
#include "DHT.h"

#define MIN_INTERVAL 2000
#define TIMEOUT UINT32_MAX

DHT::DHT(uint8_t pin, uint8_t type, uint8_t) : _pin(pin), _type(type), _pullTime(55), _lastRead(0), _lastResult(false) {
#ifdef CF_ESP32
  _bit = 0; _port = 0; _maxCycles = 1000;
#else
  _bit = digitalPinToBitMask(pin);
  _port = digitalPinToPort(pin);
  _maxCycles = microsecondsToClockCycles(1000);
#endif
}
void DHT::begin(uint8_t usec) { pinMode(_pin, INPUT_PULLUP); _lastRead = millis() - MIN_INTERVAL; _pullTime = usec; }

#ifdef CF_ESP32
// ESP32: time the pulse with micros() (pins are read through the core, not a port register)
uint32_t DHT::expectPulse(bool level) {
  uint32_t start = micros();
  while (digitalRead(_pin) == (level ? HIGH : LOW)) if (micros() - start > 1000) return TIMEOUT;
  return micros() - start + 1;
}
#else
uint32_t DHT::expectPulse(bool level) {
  uint32_t count = 0;
  uint8_t want = level ? _bit : 0;
  volatile uint8_t *in = portInputRegister(_port);
  while ((*in & _bit) == want) if (count++ >= _maxCycles) return TIMEOUT;
  return count;
}
#endif

bool DHT::read(bool force) {
  uint32_t now = millis();
  if (!force && (now - _lastRead) < MIN_INTERVAL) return _lastResult;
  _lastRead = now;
  data[0] = data[1] = data[2] = data[3] = data[4] = 0;

  pinMode(_pin, INPUT_PULLUP); delay(1);
  pinMode(_pin, OUTPUT); digitalWrite(_pin, LOW);              // start signal
  if (_type == DHT11) delay(20); else delayMicroseconds(1100);

  uint32_t cycles[80];
  {
    pinMode(_pin, INPUT_PULLUP);
    delayMicroseconds(_pullTime);
#ifndef CF_ESP32
    uint8_t s = SREG; cli();
#endif
    bool ok = expectPulse(LOW) != TIMEOUT && expectPulse(HIGH) != TIMEOUT;
    if (ok) for (int i = 0; i < 80; i += 2) { cycles[i] = expectPulse(LOW); cycles[i + 1] = expectPulse(HIGH); }
#ifndef CF_ESP32
    SREG = s;
#endif
    if (!ok) return _lastResult = false;
  }
  for (int i = 0; i < 40; i++) {
    uint32_t lo = cycles[2 * i], hi = cycles[2 * i + 1];
    if (lo == TIMEOUT || hi == TIMEOUT) return _lastResult = false;
    data[i / 8] <<= 1;
    if (hi > lo) data[i / 8] |= 1;
  }
  return _lastResult = (data[4] == ((data[0] + data[1] + data[2] + data[3]) & 0xFF));
}

float DHT::readTemperature(bool f, bool force) {
  if (!read(force)) return NAN;
  float t;
  if (_type == DHT11 || _type == DHT12) { t = data[2] + (data[3] & 0x0F) * 0.1f; if (data[3] & 0x80) t = -t; }
  else { t = ((uint16_t)(data[2] & 0x7F) << 8 | data[3]) * 0.1f; if (data[2] & 0x80) t = -t; }
  return f ? convertCtoF(t) : t;
}
float DHT::readHumidity(bool force) {
  if (!read(force)) return NAN;
  if (_type == DHT11 || _type == DHT12) return data[0] + data[1] * 0.1f;
  return ((uint16_t)data[0] << 8 | data[1]) * 0.1f;
}
float DHT::computeHeatIndex(bool isF) { float t = readTemperature(isF), h = readHumidity(); return computeHeatIndex(t, h, isF); }
float DHT::computeHeatIndex(float t, float h, bool isF) {
  if (!isF) t = convertCtoF(t);
  float hi = 0.5f * (t + 61.0f + ((t - 68.0f) * 1.2f) + (h * 0.094f));
  if (hi > 79) {
    hi = -42.379f + 2.04901523f * t + 10.14333127f * h - 0.22475541f * t * h - 0.00683783f * t * t - 0.05481717f * h * h
       + 0.00122874f * t * t * h + 0.00085282f * t * h * h - 0.00000199f * t * t * h * h;
  }
  return isF ? hi : convertFtoC(hi);
}
