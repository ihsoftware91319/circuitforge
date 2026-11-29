// BMP280 temperature / pressure sensor (I2C) with the commonly used Adafruit_BMP280 API (CircuitForge, MIT).
#pragma once
#include <Arduino.h>
#include <Wire.h>

#define BMP280_ADDRESS     0x77
#define BMP280_ADDRESS_ALT 0x76
#define BMP280_CHIPID      0x58

class Adafruit_BMP280 {
public:
  enum sensor_mode { MODE_SLEEP = 0, MODE_FORCED = 1, MODE_NORMAL = 3 };
  enum sensor_sampling { SAMPLING_NONE = 0, SAMPLING_X1, SAMPLING_X2, SAMPLING_X4, SAMPLING_X8, SAMPLING_X16 };
  enum sensor_filter { FILTER_OFF = 0, FILTER_X2, FILTER_X4, FILTER_X8, FILTER_X16 };
  enum standby_duration { STANDBY_MS_1 = 0, STANDBY_MS_63, STANDBY_MS_125, STANDBY_MS_250, STANDBY_MS_500, STANDBY_MS_1000, STANDBY_MS_2000, STANDBY_MS_4000 };

  Adafruit_BMP280(TwoWire *w = &Wire) : wire(w), addr(BMP280_ADDRESS), tFine(0) {}
  bool begin(uint8_t addr = BMP280_ADDRESS, uint8_t chipid = BMP280_CHIPID);
  void setSampling(sensor_mode mode = MODE_NORMAL, sensor_sampling t = SAMPLING_X16, sensor_sampling p = SAMPLING_X16,
                   sensor_filter f = FILTER_OFF, standby_duration d = STANDBY_MS_1);
  float readTemperature();
  float readPressure();                             // Pa
  float readAltitude(float seaLevelhPa = 1013.25);  // m
  uint8_t sensorID() { return id; }
private:
  uint8_t read8(uint8_t reg);
  uint16_t read16LE(uint8_t reg);
  uint32_t read24(uint8_t reg);
  void write8(uint8_t reg, uint8_t v);
  TwoWire *wire;
  uint8_t addr, id;
  int32_t tFine;
  uint16_t T1, P1; int16_t T2, T3, P2, P3, P4, P5, P6, P7, P8, P9;
};
