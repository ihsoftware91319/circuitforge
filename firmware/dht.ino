// DHT22 weather station. Change temperature / humidity in the sensor's Properties while it runs.
#include <DHT.h>

DHT dht(2, DHT22);

void setup() {
  Serial.begin(9600);
  dht.begin();
}

void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t) || isnan(h)) {
    Serial.println("Failed to read from DHT sensor!");
  } else {
    Serial.print("Temp: ");
    Serial.print(t, 1);
    Serial.print(" C  Humidity: ");
    Serial.print(h, 1);
    Serial.println(" %");
  }
  delay(2000);
}
