// ESP32: blink the on-board LED (GPIO2) and fade an LED on GPIO5 with LEDC PWM.
const int LED = 2;
const int FADE = 5;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  ledcAttach(FADE, 5000, 8);        // Arduino-ESP32 3.x API: pin, frequency, resolution
  Serial.println("ESP32 ready");
}

void loop() {
  digitalWrite(LED, HIGH);
  for (int duty = 0; duty <= 255; duty += 5) { ledcWrite(FADE, duty); delay(10); }
  digitalWrite(LED, LOW);
  for (int duty = 255; duty >= 0; duty -= 5) { ledcWrite(FADE, duty); delay(10); }
  Serial.printf("uptime %lu ms\n", millis());
}
