// MQTT client with the PubSubClient API, talking to ProtoSim IoT's built-in broker (any host / port is accepted).
#pragma once
#include "Arduino.h"
#include "WiFi.h"
#define MQTT_MAX_PACKET_SIZE 256
#define MQTT_CONNECTED 0
#define MQTT_DISCONNECTED -1
#define MQTT_CONNECT_FAILED -2
typedef void (*MQTT_CALLBACK_SIGNATURE)(char *, uint8_t *, unsigned int);
class PubSubClient {
public:
  PubSubClient() {}
  PubSubClient(Client &) {}
  PubSubClient(const char *domain, uint16_t port, Client &) { setServer(domain, port); }
  PubSubClient &setServer(const char *domain, uint16_t port) { host = domain; this->port = port; return *this; }
  PubSubClient &setServer(IPAddress ip, uint16_t port) { host = ip.toString(); this->port = port; return *this; }
  PubSubClient &setCallback(MQTT_CALLBACK_SIGNATURE cb) { callback = cb; return *this; }
  PubSubClient &setClient(Client &) { return *this; }
  bool setBufferSize(uint16_t) { return true; }
  PubSubClient &setKeepAlive(uint16_t) { return *this; }
  bool connect(const char *id);
  bool connect(const char *id, const char *user, const char *pass) { (void)user; (void)pass; return connect(id); }
  bool connect(const char *id, const char *willTopic, uint8_t willQos, bool willRetain, const char *willMessage) { (void)willTopic; (void)willQos; (void)willRetain; (void)willMessage; return connect(id); }
  void disconnect();
  bool connected();
  int state() { return connected() ? MQTT_CONNECTED : MQTT_DISCONNECTED; }
  bool publish(const char *topic, const char *payload, bool retained = false) { return publish(topic, (const uint8_t *)payload, strlen(payload), retained); }
  bool publish(const char *topic, const uint8_t *payload, unsigned int length, bool retained = false);
  bool publish(const char *topic, const String &payload, bool retained = false) { return publish(topic, payload.c_str(), retained); }
  bool subscribe(const char *topic, uint8_t qos = 0);
  bool unsubscribe(const char *) { return true; }
  bool loop();
private:
  String host = "broker"; uint16_t port = 1883;
  MQTT_CALLBACK_SIGNATURE callback = nullptr;
};
