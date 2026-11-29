// Sweep a servo on pin 9 back and forth.
#include <Servo.h>

Servo arm;

void setup() {
  arm.attach(9);
}

void loop() {
  for (int angle = 0; angle <= 180; angle += 2) { arm.write(angle); delay(20); }
  for (int angle = 180; angle >= 0; angle -= 2) { arm.write(angle); delay(20); }
}
