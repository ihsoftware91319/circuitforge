// Simulated Wi-Fi: any SSID connects after ~1 s of simulated time. Traffic goes to ProtoSim IoT's built-in MQTT broker.
#pragma once
#include "Arduino.h"
#include "IPAddress.h"
typedef enum { WL_IDLE_STATUS = 0, WL_NO_SSID_AVAIL = 1, WL_SCAN_COMPLETED = 2, WL_CONNECTED = 3, WL_CONNECT_FAILED = 4, WL_CONNECTION_LOST = 5, WL_DISCONNECTED = 6 } wl_status_t;
#define WIFI_STA 1
#define WIFI_AP 2
#define WIFI_AP_STA 3
class WiFiClass {
public:
  wl_status_t begin(const char *ssid, const char *pass = nullptr, int32_t channel = 0, const uint8_t *bssid = nullptr, bool connect = true);
  wl_status_t begin(const String &ssid, const String &pass) { return begin(ssid.c_str(), pass.c_str()); }
  wl_status_t status();
  bool isConnected() { return status() == WL_CONNECTED; }
  bool disconnect(bool wifioff = false, bool eraseap = false);
  bool mode(int) { return true; }
  bool setHostname(const char *) { return true; }
  void setAutoReconnect(bool) {}
  bool reconnect() { return true; }
  IPAddress localIP() { return status() == WL_CONNECTED ? IPAddress(192, 168, 1, 42) : IPAddress(); }
  IPAddress gatewayIP() { return IPAddress(192, 168, 1, 1); }
  String macAddress() { return String("24:0A:C4:CF:00:01"); }
  String SSID() { return ssid; }
  int32_t RSSI() { return status() == WL_CONNECTED ? -48 : 0; }
private:
  String ssid;
};
extern WiFiClass WiFi;
class Client : public Stream {
public:
  int available() override { return 0; }
  int read() override { return -1; }
  size_t write(uint8_t) override { return 1; }
  using Print::write;
  virtual int connect(const char *, uint16_t) { return 1; }
  virtual void stop() {}
  virtual uint8_t connected() { return 1; }
};
class WiFiClient : public Client {};
class WiFiClientSecure : public WiFiClient { public: void setInsecure() {} void setCACert(const char *) {} };
