// Servo on ESP32 (ESP32Servo-compatible): 50 Hz PWM with 0.5–2.4 ms pulses.
#pragma once
#include "Arduino.h"
#include "cf_host.h"
class Servo {
public:
  int attach(int pin, int minUs = 544, int maxUs = 2400) { this->pin = pin; mn = minUs; mx = maxUs; pinMode(pin, OUTPUT); writeMicroseconds(us); return 1; }
  void detach() { if (pin >= 0) cf_pwm_off(); pin = -1; }
  void write(int v) { if (v < 200) { v = constrain(v, 0, 180); writeMicroseconds(mn + (long)(mx - mn) * v / 180); } else writeMicroseconds(v); }
  void writeMicroseconds(int v) { us = constrain(v, mn, mx); if (pin >= 0) cf_pwm(pin, 50, us / 20000.0); }
  int read() { return (int)((long)(us - mn) * 180 / (mx - mn)); }
  int readMicroseconds() { return us; }
  bool attached() { return pin >= 0; }
  void setPeriodHertz(int) {}
private:
  void cf_pwm_off() { cf_pwm(pin, 0, 0); }
  int pin = -1, mn = 544, mx = 2400, us = 1500;
};
