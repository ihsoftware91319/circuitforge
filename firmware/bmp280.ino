// BMP280 barometer over I2C. Change temperature / pressure in the sensor's Properties.
#include <Adafruit_BMP280.h>

Adafruit_BMP280 bmp;

void setup() {
  Serial.begin(9600);
  if (!bmp.begin(0x76)) {
    Serial.println("BMP280 not found - check wiring and address");
    while (1);
  }
}

void loop() {
  Serial.print("Temp: ");
  Serial.print(bmp.readTemperature());
  Serial.print(" C  Pressure: ");
  Serial.print(bmp.readPressure() / 100.0);
  Serial.print(" hPa  Altitude: ");
  Serial.print(bmp.readAltitude(1013.25));
  Serial.println(" m");
  delay(1000);
}
