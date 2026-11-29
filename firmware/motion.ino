// Motion light: the PIR on pin 2 switches the relay on pin 7 for 3 s after the last motion.
const int PIR = 2, RELAY = 7;
const unsigned long HOLD_MS = 3000;
unsigned long lastMotion = 0;
bool lightOn = false;

void setup() {
  Serial.begin(9600);
  pinMode(PIR, INPUT);
  pinMode(RELAY, OUTPUT);
}

void loop() {
  if (digitalRead(PIR) == HIGH) {
    lastMotion = millis();
    if (!lightOn) { Serial.println("Motion! Light ON"); lightOn = true; }
  }
  if (lightOn && millis() - lastMotion > HOLD_MS) {
    Serial.println("Light OFF");
    lightOn = false;
  }
  digitalWrite(RELAY, lightOn ? HIGH : LOW);
  delay(10);
}
