// DC motor speed control: PWM on pin 9 drives the NPN transistor's base through 1 kΩ.

void setup() {
  pinMode(9, OUTPUT);
}

void loop() {
  for (int speed = 0; speed <= 255; speed += 5) { analogWrite(9, speed); delay(40); }
  for (int speed = 255; speed >= 0; speed -= 5) { analogWrite(9, speed); delay(40); }
}
