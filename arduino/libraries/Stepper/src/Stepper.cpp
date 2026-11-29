// Stepper-compatible driver (CircuitForge, MIT).
#include "Stepper.h"

Stepper::Stepper(int steps, int a, int b) : direction(0), numSteps(steps), pinCount(2), stepNumber(0), stepDelay(0), lastStep(0), p1(a), p2(b), p3(-1), p4(-1) {
  pinMode(p1, OUTPUT); pinMode(p2, OUTPUT);
}
Stepper::Stepper(int steps, int a, int b, int c, int d) : direction(0), numSteps(steps), pinCount(4), stepNumber(0), stepDelay(0), lastStep(0), p1(a), p2(b), p3(c), p4(d) {
  pinMode(p1, OUTPUT); pinMode(p2, OUTPUT); pinMode(p3, OUTPUT); pinMode(p4, OUTPUT);
}
void Stepper::setSpeed(long rpm) { if (rpm > 0) stepDelay = 60L * 1000L * 1000L / numSteps / rpm; }

void Stepper::step(int steps) {
  int left = abs(steps);
  direction = steps > 0 ? 1 : 0;
  while (left > 0) {
    unsigned long now = micros();
    if (now - lastStep >= stepDelay) {
      lastStep = now;
      if (direction) { if (++stepNumber == numSteps) stepNumber = 0; }
      else { if (stepNumber == 0) stepNumber = numSteps; stepNumber--; }
      left--;
      stepMotor(stepNumber % 4);
    }
  }
}

void Stepper::stepMotor(int s) {
  static const uint8_t two[4]  = {0b01, 0b11, 0b10, 0b00};
  static const uint8_t four[4] = {0b1010, 0b0110, 0b0101, 0b1001};   // pin1..pin4 = bit3..bit0
  if (pinCount == 2) { digitalWrite(p1, two[s] >> 1 & 1); digitalWrite(p2, two[s] & 1); return; }
  uint8_t v = four[s];
  digitalWrite(p1, v >> 3 & 1); digitalWrite(p2, v >> 2 & 1); digitalWrite(p3, v >> 1 & 1); digitalWrite(p4, v & 1);
}
