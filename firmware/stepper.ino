// 28BYJ-48 stepper through a ULN2003 board. Note the 8, 10, 9, 11 pin order this motor needs.
#include <Stepper.h>

const int STEPS_PER_REV = 2048;
Stepper motor(STEPS_PER_REV, 8, 10, 9, 11);

void setup() {
  motor.setSpeed(7);   // rpm
}

void loop() {
  motor.step(STEPS_PER_REV);    // one full turn clockwise
  delay(500);
}
