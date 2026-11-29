// Turn the potentiometer (A0) to dim the LED on pin 9. Values are printed on the serial monitor.

void setup() {
  Serial.begin(9600);
  pinMode(9, OUTPUT);
}

void loop() {
  int value = analogRead(A0);          // 0..1023
  analogWrite(9, value / 4);           // 0..255
  Serial.print("A0=");
  Serial.print(value);
  Serial.print("  duty=");
  Serial.print(value * 100L / 1023);
  Serial.println("%");
  delay(100);
}
