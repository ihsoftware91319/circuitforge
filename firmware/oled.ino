// SSD1306 OLED over I2C (SDA = A4, SCL = A5): text, a frame and a bouncing ball.
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);
int ballX = 10, dx = 3;

void setup() {
  Serial.begin(9600);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("SSD1306 not found - check wiring and address");
    for (;;);
  }
  Serial.println("OLED ready");
}

void loop() {
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.print("Hello, OLED!");
  display.setCursor(0, 12);
  display.print("Uptime: ");
  display.print(millis() / 1000);
  display.print(" s");
  display.drawRect(0, 24, 128, 40, SSD1306_WHITE);
  display.fillCircle(ballX, 44, 6, SSD1306_WHITE);
  display.display();

  ballX += dx;
  if (ballX < 8 || ballX > 119) dx = -dx;
  delay(30);
}
