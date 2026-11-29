// Stepper-compatible driver (ProtoSim IoT, MIT). 2- and 4-wire, same step sequences as the Arduino library.
#pragma once
#include <Arduino.h>

class Stepper {
public:
  Stepper(int steps, int pin1, int pin2);
  Stepper(int steps, int pin1, int pin2, int pin3, int pin4);
  void setSpeed(long rpm);
  void step(int steps);
  int version() { return 5; }
private:
  void stepMotor(int phase);
  int direction, numSteps, pinCount, stepNumber;
  unsigned long stepDelay, lastStep;
  int p1, p2, p3, p4;
};
