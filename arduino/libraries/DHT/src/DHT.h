// DHT11/DHT22-compatible driver with the common "DHT sensor library" API (ProtoSim IoT, MIT).
#pragma once
#include <Arduino.h>

#define DHT11  11
#define DHT12  12
#define DHT21  21
#define DHT22  22
#define AM2301 21

class DHT {
public:
  DHT(uint8_t pin, uint8_t type, uint8_t count = 6);
  void begin(uint8_t usec = 55);
  float readTemperature(bool fahrenheit = false, bool force = false);
  float readHumidity(bool force = false);
  float convertCtoF(float c) { return c * 1.8f + 32; }
  float convertFtoC(float f) { return (f - 32) * 0.55555f; }
  float computeHeatIndex(float t, float h, bool isFahrenheit = true);
  float computeHeatIndex(bool isFahrenheit = true);
  bool read(bool force = false);
private:
  uint32_t expectPulse(bool level);
  uint8_t _pin, _type, _bit, _port, _pullTime;
  uint8_t data[5];
  uint32_t _lastRead, _maxCycles;
  bool _lastResult;
};
