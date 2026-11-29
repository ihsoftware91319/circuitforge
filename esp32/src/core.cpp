// CircuitForge ESP32 runtime (behavioural): implements the Arduino-ESP32 API on top of simulator imports.
#include "Arduino.h"
#include "Wire.h"
#include "WiFi.h"
#include "PubSubClient.h"
#include "cf_host.h"

// ------------------------------------------------------------------ memory
void *operator new(size_t n) { return malloc(n ? n : 1); }
void *operator new[](size_t n) { return malloc(n ? n : 1); }
void operator delete(void *p) noexcept { free(p); }
void operator delete[](void *p) noexcept { free(p); }
void operator delete(void *p, size_t) noexcept { free(p); }
void operator delete[](void *p, size_t) noexcept { free(p); }
extern "C" void __cxa_pure_virtual() { abort(); }

// asyncify needs a scratch area for saved call stacks
static uint32_t asyncifyData[2 + 16384 / 4];
extern "C" __attribute__((export_name("cf_asyncify_data"))) void *cf_asyncify_data() {
  asyncifyData[0] = (uint32_t)(uintptr_t)&asyncifyData[2];
  asyncifyData[1] = (uint32_t)(uintptr_t)&asyncifyData[2 + 16384 / 4];
  return asyncifyData;
}

// ------------------------------------------------------------------ interrupts (serviced at API call boundaries)
static void (*isrs[40])(void);
static void serviceInterrupts() {
  for (int pin; (pin = cf_isr_take()) >= 0;) if (pin < 40 && isrs[pin]) isrs[pin]();
}
extern "C" void attachInterrupt(uint8_t pin, void (*isr)(void), int mode) { if (pin < 40) { isrs[pin] = isr; cf_isr_mode(pin, mode); } }
extern "C" void detachInterrupt(uint8_t pin) { if (pin < 40) { isrs[pin] = nullptr; cf_isr_mode(pin, 0); } }

// ------------------------------------------------------------------ GPIO, ADC, time
extern "C" void pinMode(uint8_t pin, uint8_t mode) { cf_pin_mode(pin, mode); }
extern "C" void digitalWrite(uint8_t pin, uint8_t val) { cf_pin_write(pin, val ? 1 : 0); }
extern "C" int digitalRead(uint8_t pin) { int v = cf_pin_read(pin); serviceInterrupts(); return v; }
static uint8_t adcBits = 12;
extern "C" uint16_t analogRead(uint8_t pin) { int v = cf_adc_read(pin); serviceInterrupts(); return adcBits >= 12 ? v << (adcBits - 12) : v >> (12 - adcBits); }
extern "C" uint32_t analogReadMilliVolts(uint8_t pin) { return (uint32_t)cf_adc_read(pin) * 3300 / 4095; }
extern "C" void analogReadResolution(uint8_t bits) { adcBits = bits < 9 ? 9 : bits > 16 ? 16 : bits; }
extern "C" void analogSetAttenuation(int) {}
extern "C" unsigned long millis(void) { serviceInterrupts(); return (unsigned long)(cf_now_us() / 1000.0); }
extern "C" unsigned long micros(void) { serviceInterrupts(); return (unsigned long)cf_now_us(); }
extern "C" void delay(uint32_t ms) { cf_delay_us(ms * 1000.0); serviceInterrupts(); }
extern "C" void delayMicroseconds(uint32_t us) { cf_delay_us(us); serviceInterrupts(); }
extern "C" void yield(void) { cf_yield(); serviceInterrupts(); }
extern "C" uint32_t temperatureRead(void) { return 45; }

extern "C" unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout) {
  double start = cf_now_us(), limit = start + (timeout ? timeout : 1000000UL);
  while (cf_pin_read(pin) == state) if (cf_now_us() > limit) return 0;      // wait for any previous pulse to end
  while (cf_pin_read(pin) != state) if (cf_now_us() > limit) return 0;      // wait for the pulse to start
  double t0 = cf_now_us();
  while (cf_pin_read(pin) == state) if (cf_now_us() > limit) return 0;
  return (unsigned long)(cf_now_us() - t0);
}
extern "C" unsigned long pulseInLong(uint8_t pin, uint8_t state, unsigned long timeout) { return pulseIn(pin, state, timeout); }
extern "C" void shiftOut(uint8_t data, uint8_t clock, uint8_t order, uint8_t val) {
  for (int i = 0; i < 8; i++) {
    digitalWrite(data, order == LSBFIRST ? (val >> i) & 1 : (val >> (7 - i)) & 1);
    digitalWrite(clock, HIGH); digitalWrite(clock, LOW);
  }
}
extern "C" uint8_t shiftIn(uint8_t data, uint8_t clock, uint8_t order) {
  uint8_t v = 0;
  for (int i = 0; i < 8; i++) {
    digitalWrite(clock, HIGH);
    if (order == LSBFIRST) v |= digitalRead(data) << i; else v |= digitalRead(data) << (7 - i);
    digitalWrite(clock, LOW);
  }
  return v;
}

// ------------------------------------------------------------------ PWM (LEDC)
struct Ledc { int pin = -1; uint32_t freq = 5000; uint8_t bits = 8; uint32_t duty = 0; };
static Ledc chans[16];
static int pinChan[40];
static bool pinChanInit = false;
static void initMap() { if (!pinChanInit) { for (int i = 0; i < 40; i++) pinChan[i] = -1; pinChanInit = true; } }
static void push(int ch) {
  Ledc &c = chans[ch];
  if (c.pin < 0) return;
  double maxv = (double)((1UL << c.bits) - 1);
  cf_pwm(c.pin, c.freq, c.duty >= maxv ? 1.0 : c.duty / (maxv + 1));
}
static int freeChan() { for (int i = 0; i < 16; i++) if (chans[i].pin < 0) return i; return 15; }
extern "C" uint32_t ledcSetup(uint8_t ch, uint32_t freq, uint8_t bits) { if (ch < 16) { chans[ch].freq = freq; chans[ch].bits = bits; push(ch); } return freq; }
extern "C" void ledcAttachPin(uint8_t pin, uint8_t ch) { initMap(); if (ch < 16 && pin < 40) { chans[ch].pin = pin; pinChan[pin] = ch; push(ch); } }
extern "C" void ledcDetachPin(uint8_t pin) { initMap(); if (pin < 40 && pinChan[pin] >= 0) { chans[pinChan[pin]].pin = -1; pinChan[pin] = -1; cf_pwm(pin, 0, 0); } }
extern "C" bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t bits, uint8_t ch) { ledcSetup(ch, freq, bits); ledcAttachPin(pin, ch); return true; }
extern "C" bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t bits) { initMap(); return ledcAttachChannel(pin, freq, bits, pinChan[pin] >= 0 ? pinChan[pin] : freeChan()); }
extern "C" bool ledcDetach(uint8_t pin) { ledcDetachPin(pin); return true; }
// 2.x passes a channel, 3.x a pin: a pin that was attached wins, otherwise it is a channel number
static int chanOf(uint8_t x) { initMap(); return x < 40 && pinChan[x] >= 0 ? pinChan[x] : (x < 16 ? x : -1); }
extern "C" void ledcWrite(uint8_t x, uint32_t duty) { int ch = chanOf(x); if (ch >= 0) { chans[ch].duty = duty; push(ch); } }
extern "C" uint32_t ledcRead(uint8_t x) { int ch = chanOf(x); return ch >= 0 ? chans[ch].duty : 0; }
extern "C" uint32_t ledcWriteTone(uint8_t x, uint32_t freq) {
  int ch = chanOf(x); if (ch < 0) return 0;
  chans[ch].freq = freq; chans[ch].duty = freq ? (1UL << (chans[ch].bits - 1)) : 0; push(ch); return freq;
}
static uint8_t writeBits = 8; static uint32_t writeFreq = 1000;
extern "C" void analogWriteResolution(uint8_t bits) { writeBits = bits; }
extern "C" void analogWriteFrequency(uint32_t f) { writeFreq = f; }
extern "C" void analogWrite(uint8_t pin, int value) {
  initMap();
  if (pin >= 40) return;
  if (pinChan[pin] < 0) ledcAttach(pin, writeFreq, writeBits);
  ledcWrite(pin, value < 0 ? 0 : value);
}
extern "C" void tone(uint8_t pin, unsigned int frequency, unsigned long duration) {
  cf_pwm(pin, frequency, frequency ? 0.5 : 0);
  if (duration) { delay(duration); cf_pwm(pin, 0, 0); }
}
void tone(uint8_t pin, unsigned int frequency) { tone(pin, frequency, 0); }
extern "C" void noTone(uint8_t pin) { cf_pwm(pin, 0, 0); }

// ------------------------------------------------------------------ misc
long random(long howbig) { return howbig > 0 ? (long)(cf_random() % (uint32_t)howbig) : 0; }
long random(long lo, long hi) { return hi > lo ? lo + random(hi - lo) : lo; }
void randomSeed(unsigned long) {}
long map(long x, long a, long b, long c, long d) { return b == a ? c : (x - a) * (d - c) / (b - a) + c; }
EspClass ESP;
void EspClass::restart() { cf_delay_us(1e12); }

// ------------------------------------------------------------------ Serial
HardwareSerial Serial;
int HardwareSerial::available() { int n = cf_serial_available(); serviceInterrupts(); return n; }
int HardwareSerial::read() { return cf_serial_read(); }
int HardwareSerial::peek() { return -1; }
size_t HardwareSerial::write(uint8_t c) { cf_serial_write((const char *)&c, 1); return 1; }
size_t HardwareSerial::write(const uint8_t *b, size_t n) { cf_serial_write((const char *)b, (int)n); return n; }

// ------------------------------------------------------------------ Print
size_t Print::write(const uint8_t *b, size_t n) { size_t k = 0; while (n--) k += write(*b++); return k; }
size_t Print::printf(const char *fmt, ...) {
  char small[128]; va_list ap; va_start(ap, fmt);
  int n = vsnprintf(small, sizeof small, fmt, ap); va_end(ap);
  if (n < (int)sizeof small) return write((const uint8_t *)small, n);
  char *big = (char *)malloc(n + 1); va_start(ap, fmt); vsnprintf(big, n + 1, fmt, ap); va_end(ap);
  size_t r = write((const uint8_t *)big, n); free(big); return r;
}
static size_t printNum(Print &p, unsigned long long v, int base, bool neg) {
  char buf[70]; char *s = &buf[sizeof buf - 1]; *s = 0;
  if (base < 2) base = 10;
  do { int d = v % base; *--s = d < 10 ? '0' + d : 'A' + d - 10; v /= base; } while (v);
  if (neg) *--s = '-';
  return p.write(s);
}
size_t Print::print(long v, int base) { return base == 10 && v < 0 ? printNum(*this, (unsigned long long)(-(long long)v), 10, true) : printNum(*this, (unsigned long)v, base, false); }
size_t Print::print(unsigned long v, int base) { return printNum(*this, v, base, false); }
size_t Print::print(long long v, int base) { return base == 10 && v < 0 ? printNum(*this, (unsigned long long)(-v), 10, true) : printNum(*this, (unsigned long long)v, base, false); }
size_t Print::print(unsigned long long v, int base) { return printNum(*this, v, base, false); }
size_t Print::print(double v, int digits) {
  if (isnan(v)) return write("nan");
  if (isinf(v)) return write("inf");
  char buf[48]; snprintf(buf, sizeof buf, "%.*f", digits < 0 ? 0 : digits > 10 ? 10 : digits, v); return write(buf);
}

// ------------------------------------------------------------------ Stream
int Stream::timedRead() { unsigned long t = millis(); do { int c = read(); if (c >= 0) return c; yield(); } while (millis() - t < timeout); return -1; }
String Stream::readString() { String s; int c; while ((c = timedRead()) >= 0) s += (char)c; return s; }
String Stream::readStringUntil(char term) { String s; int c; while ((c = timedRead()) >= 0 && c != term) s += (char)c; return s; }
size_t Stream::readBytes(char *b, size_t n) { size_t k = 0; int c; while (k < n && (c = timedRead()) >= 0) b[k++] = (char)c; return k; }
size_t Stream::readBytesUntil(char term, char *b, size_t n) { size_t k = 0; int c; while (k < n && (c = timedRead()) >= 0 && c != term) b[k++] = (char)c; return k; }
long Stream::parseInt() { String s = readStringUntil('\n'); return s.toInt(); }
float Stream::parseFloat() { String s = readStringUntil('\n'); return s.toFloat(); }

// ------------------------------------------------------------------ String
void String::set(const char *s, unsigned int n) { reserve(n); memcpy(buf, s, n); buf[n] = 0; len = n; }
void String::reserve(unsigned int n) { if (n + 1 <= cap) return; unsigned int c = n + 1 < 16 ? 16 : n + 1; char *b = (char *)realloc(cap ? buf : nullptr, c); if (!cap) b[0] = 0; buf = b; cap = c; }
String::String(const char *s) : buf(nullptr), len(0), cap(0) { s = s ? s : ""; set(s, strlen(s)); }
String::String(const String &s) : buf(nullptr), len(0), cap(0) { set(s.buf, s.len); }
String::String(String &&s) : buf(s.buf), len(s.len), cap(s.cap) { s.buf = nullptr; s.len = s.cap = 0; s.set("", 0); }
String::String(char c) : buf(nullptr), len(0), cap(0) { set(&c, 1); }
static String fromFmt(const char *fmt, long long v) { char b[40]; snprintf(b, sizeof b, fmt, v); return String(b); }
static String fromBase(unsigned long long v, int base) { char b[70]; char *s = &b[69]; *s = 0; do { int d = v % base; *--s = d < 10 ? '0' + d : 'a' + d - 10; v /= base; } while (v); return String(s); }
String::String(int v, unsigned char base) : buf(nullptr), len(0), cap(0) { *this = base == 10 ? fromFmt("%lld", v) : fromBase((unsigned)v, base); }
String::String(unsigned int v, unsigned char base) : buf(nullptr), len(0), cap(0) { *this = base == 10 ? fromFmt("%llu", v) : fromBase(v, base); }
String::String(long v, unsigned char base) : buf(nullptr), len(0), cap(0) { *this = base == 10 ? fromFmt("%lld", v) : fromBase((unsigned long)v, base); }
String::String(unsigned long v, unsigned char base) : buf(nullptr), len(0), cap(0) { *this = base == 10 ? fromFmt("%llu", v) : fromBase(v, base); }
String::String(float v, unsigned int d) : buf(nullptr), len(0), cap(0) { char b[48]; snprintf(b, sizeof b, "%.*f", (int)d, (double)v); set(b, strlen(b)); }
String::String(double v, unsigned int d) : buf(nullptr), len(0), cap(0) { char b[48]; snprintf(b, sizeof b, "%.*f", (int)d, v); set(b, strlen(b)); }
String::~String() { free(buf); }
String &String::operator=(const String &s) { if (this != &s) set(s.buf, s.len); return *this; }
String &String::operator=(String &&s) { if (this != &s) { free(buf); buf = s.buf; len = s.len; cap = s.cap; s.buf = nullptr; s.len = s.cap = 0; s.set("", 0); } return *this; }
String &String::operator=(const char *s) { s = s ? s : ""; set(s, strlen(s)); return *this; }
bool String::concat(const String &s) { unsigned int n = len + s.len; reserve(n); memmove(buf + len, s.buf, s.len + 1); len = n; return true; }
bool String::concat(const char *s) { return concat(String(s)); }
bool String::concat(char c) { reserve(len + 1); buf[len++] = c; buf[len] = 0; return true; }
char &String::operator[](unsigned int i) { static char dummy; return i < len ? buf[i] : (dummy = 0); }
bool String::equalsIgnoreCase(const String &s) const { if (len != s.len) return false; for (unsigned i = 0; i < len; i++) if ((buf[i] | 32) != (s.buf[i] | 32)) return false; return true; }
int String::indexOf(char c, unsigned int from) const { if (from >= len) return -1; const char *p = strchr(buf + from, c); return p ? (int)(p - buf) : -1; }
int String::indexOf(const String &s, unsigned int from) const { if (from > len) return -1; const char *p = strstr(buf + from, s.buf); return p ? (int)(p - buf) : -1; }
int String::lastIndexOf(char c) const { const char *p = strrchr(buf, c); return p ? (int)(p - buf) : -1; }
String String::substring(unsigned int a, unsigned int b) const { if (a > b) { unsigned t = a; a = b; b = t; } if (a > len) a = len; if (b > len) b = len; String r; r.set(buf + a, b - a); return r; }
void String::replace(const String &f, const String &w) { if (!f.len) return; String out; unsigned i = 0; while (i < len) { if (strncmp(buf + i, f.buf, f.len) == 0) { out += w; i += f.len; } else out += buf[i++]; } *this = out; }
void String::remove(unsigned int i, unsigned int n) { if (i >= len) return; if (n > len - i) n = len - i; memmove(buf + i, buf + i + n, len - i - n + 1); len -= n; }
void String::toLowerCase() { for (unsigned i = 0; i < len; i++) if (buf[i] >= 'A' && buf[i] <= 'Z') buf[i] += 32; }
void String::toUpperCase() { for (unsigned i = 0; i < len; i++) if (buf[i] >= 'a' && buf[i] <= 'z') buf[i] -= 32; }
void String::trim() { unsigned a = 0, b = len; while (a < b && (buf[a] == ' ' || buf[a] == '\t' || buf[a] == '\r' || buf[a] == '\n')) a++; while (b > a && (buf[b - 1] == ' ' || buf[b - 1] == '\t' || buf[b - 1] == '\r' || buf[b - 1] == '\n')) b--; *this = substring(a, b); }
String operator+(const String &a, const String &b) { String r(a); r += b; return r; }
String operator+(const String &a, const char *b) { String r(a); r += b; return r; }
String operator+(const char *a, const String &b) { String r(a); r += b; return r; }
String operator+(const String &a, char b) { String r(a); r += b; return r; }
String operator+(const String &a, int b) { String r(a); r += b; return r; }
String operator+(const String &a, unsigned int b) { String r(a); r += b; return r; }
String operator+(const String &a, long b) { String r(a); r += b; return r; }
String operator+(const String &a, unsigned long b) { String r(a); r += b; return r; }
String operator+(const String &a, float b) { String r(a); r += b; return r; }
String operator+(const String &a, double b) { String r(a); r += b; return r; }

// ------------------------------------------------------------------ Wire
TwoWire Wire;
uint8_t TwoWire::endTransmission(bool sendStop) {
  if (!cf_i2c_start(addr, 0)) { cf_i2c_stop(); txLen = 0; return 2; }     // address NACK
  uint8_t err = 0;
  for (int i = 0; i < txLen; i++) if (!cf_i2c_write(tx[i])) { err = 3; break; }
  if (sendStop || err) cf_i2c_stop();
  txLen = 0;
  return err;
}
uint8_t TwoWire::requestFrom(uint8_t address, uint8_t quantity, bool sendStop) {
  rxLen = rxPos = 0;
  if (quantity > sizeof rx) quantity = sizeof rx;
  if (!cf_i2c_start(address, 1)) { cf_i2c_stop(); return 0; }
  for (int i = 0; i < quantity; i++) rx[rxLen++] = (uint8_t)cf_i2c_read();
  if (sendStop) cf_i2c_stop();
  return rxLen;
}

// ------------------------------------------------------------------ WiFi + MQTT
WiFiClass WiFi;
wl_status_t WiFiClass::begin(const char *s, const char *, int32_t, const uint8_t *, bool) { ssid = s ? s : ""; cf_wifi_begin(ssid.c_str(), ssid.length()); return status(); }
wl_status_t WiFiClass::status() { int s = cf_wifi_status(); serviceInterrupts(); return (wl_status_t)s; }
bool WiFiClass::disconnect(bool, bool) { cf_wifi_disconnect(); return true; }
bool PubSubClient::connect(const char *id) { return cf_mqtt_connect(host.c_str(), host.length(), port, id, strlen(id)) != 0; }
void PubSubClient::disconnect() { cf_mqtt_disconnect(); }
bool PubSubClient::connected() { return cf_mqtt_connected() != 0; }
bool PubSubClient::publish(const char *t, const uint8_t *p, unsigned int n, bool r) { return cf_mqtt_publish(t, strlen(t), p, n, r) != 0; }
bool PubSubClient::subscribe(const char *t, uint8_t) { return cf_mqtt_subscribe(t, strlen(t)) != 0; }
bool PubSubClient::loop() {
  static char topic[128]; static uint8_t payload[MQTT_MAX_PACKET_SIZE + 1]; int lens[2];
  while (cf_mqtt_poll(topic, sizeof topic - 1, payload, MQTT_MAX_PACKET_SIZE, lens)) {
    topic[lens[0]] = 0; payload[lens[1]] = 0;
    if (callback) callback(topic, payload, lens[1]);
  }
  serviceInterrupts();
  return connected();
}

// ------------------------------------------------------------------ entry points called by the simulator
extern "C" __attribute__((export_name("cf_setup"))) void cf_setup() { setup(); }
extern "C" __attribute__((export_name("cf_loop"))) void cf_loop() { loop(); serviceInterrupts(); }
