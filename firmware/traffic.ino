// Traffic light: red on 7, yellow on 10, green on 13.
const int RED = 7, YELLOW = 10, GREEN = 13;

void lights(bool r, bool y, bool g) {
  digitalWrite(RED, r);
  digitalWrite(YELLOW, y);
  digitalWrite(GREEN, g);
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  lights(1, 0, 0); delay(2000);   // stop
  lights(0, 0, 1); delay(2000);   // go
  lights(0, 1, 0); delay(700);    // caution
}
