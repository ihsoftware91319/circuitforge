// ESP32 + SSD1306 OLED on I2C (SDA 21, SCL 22) showing the potentiometer on GPIO34 (12-bit ADC).
#include <Wire.h>
#include <Adafruit_SSD1306.h>
#include <WiFi.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("SSD1306 not found");
    for (;;) delay(1000);
  }
  WiFi.begin("CircuitForge-WiFi", "simulated");
}

void loop() {
  int raw = analogRead(34);
  float volts = raw * 3.3 / 4095;

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("ESP32 + OLED");
  display.printf("ADC34: %4d\n", raw);
  display.printf("Volts: %.2f V\n", volts);
  display.print("WiFi: ");
  display.println(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("connecting"));
  display.drawRect(0, 50, 128, 12, SSD1306_WHITE);
  display.fillRect(2, 52, map(raw, 0, 4095, 0, 124), 8, SSD1306_WHITE);
  display.display();
  delay(100);
}
