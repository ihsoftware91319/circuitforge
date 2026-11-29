// 74HC595 shift register: 3 pins drive 7 LEDs of the bar graph ("Knight Rider").
const int DATA = 11;   // DS
const int CLOCK = 8;   // SHCP
const int LATCH = 9;   // STCP

void show(byte pattern) {
  digitalWrite(LATCH, LOW);
  shiftOut(DATA, CLOCK, MSBFIRST, pattern);
  digitalWrite(LATCH, HIGH);           // outputs update on the rising edge
}

void setup() {
  pinMode(DATA, OUTPUT);
  pinMode(CLOCK, OUTPUT);
  pinMode(LATCH, OUTPUT);
}

void loop() {
  for (int i = 1; i < 7; i++) { show(1 << i); delay(80); }
  for (int i = 7; i > 1; i--) { show(1 << i); delay(80); }
}
