// ESP32 IoT node: publishes DHT22 readings over MQTT and switches an LED from the "home/room/led" topic.
// Open the IoT tab to watch the messages and send "on" / "off".
#include <WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>

const char *SSID = "CircuitForge-WiFi";
const char *PASS = "simulated";
const int LED = 5;

WiFiClient net;
PubSubClient mqtt(net);
DHT dht(15, DHT22);
unsigned long lastSend = 0;

void onMessage(char *topic, byte *payload, unsigned int length) {
  String msg;
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  Serial.printf("<- %s: %s\n", topic, msg.c_str());
  if (String(topic) == "home/room/led") digitalWrite(LED, msg == "on" ? HIGH : LOW);
}

void connectAll() {
  Serial.print("Connecting to Wi-Fi");
  WiFi.begin(SSID, PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(250); Serial.print("."); }
  Serial.print(" connected, IP ");
  Serial.println(WiFi.localIP());

  mqtt.setServer("broker.local", 1883);
  mqtt.setCallback(onMessage);
  while (!mqtt.connect("esp32-room")) delay(500);
  mqtt.subscribe("home/room/led");
  Serial.println("MQTT connected");
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  dht.begin();
  connectAll();
}

void loop() {
  if (!mqtt.connected()) connectAll();
  mqtt.loop();
  if (millis() - lastSend > 2000) {
    lastSend = millis();
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (!isnan(t) && !isnan(h)) {
      mqtt.publish("home/room/temperature", String(t, 1));
      mqtt.publish("home/room/humidity", String(h, 1));
      Serial.printf("-> %.1f C  %.1f %%\n", t, h);
    }
  }
  delay(10);
}
