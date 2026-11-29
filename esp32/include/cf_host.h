// Calls into the ProtoSim IoT simulator (WebAssembly imports). Internal to the ESP32 runtime.
#pragma once
#include <stdint.h>
#include <stddef.h>
#define CF_IMPORT(name) __attribute__((import_module("env"), import_name(#name)))
#ifdef __cplusplus
extern "C" {
#endif
CF_IMPORT(cf_pin_mode)   void     cf_pin_mode(int pin, int mode);
CF_IMPORT(cf_pin_write)  void     cf_pin_write(int pin, int value);
CF_IMPORT(cf_pin_read)   int      cf_pin_read(int pin);
CF_IMPORT(cf_adc_read)   int      cf_adc_read(int pin);
CF_IMPORT(cf_pwm)        void     cf_pwm(int pin, double freq, double duty);
CF_IMPORT(cf_now_us)     double   cf_now_us(void);
CF_IMPORT(cf_delay_us)   void     cf_delay_us(double us);
CF_IMPORT(cf_yield)      void     cf_yield(void);
CF_IMPORT(cf_isr_take)   int      cf_isr_take(void);
CF_IMPORT(cf_isr_mode)   void     cf_isr_mode(int pin, int mode);
CF_IMPORT(cf_serial_write) void   cf_serial_write(const char *p, int n);
CF_IMPORT(cf_serial_available) int cf_serial_available(void);
CF_IMPORT(cf_serial_read) int     cf_serial_read(void);
CF_IMPORT(cf_i2c_start)  int      cf_i2c_start(int addr, int read);
CF_IMPORT(cf_i2c_write)  int      cf_i2c_write(int v);
CF_IMPORT(cf_i2c_read)   int      cf_i2c_read(void);
CF_IMPORT(cf_i2c_stop)   void     cf_i2c_stop(void);
CF_IMPORT(cf_wifi_begin) void     cf_wifi_begin(const char *ssid, int n);
CF_IMPORT(cf_wifi_status) int     cf_wifi_status(void);
CF_IMPORT(cf_wifi_disconnect) void cf_wifi_disconnect(void);
CF_IMPORT(cf_mqtt_connect) int    cf_mqtt_connect(const char *host, int hn, int port, const char *id, int idn);
CF_IMPORT(cf_mqtt_connected) int  cf_mqtt_connected(void);
CF_IMPORT(cf_mqtt_disconnect) void cf_mqtt_disconnect(void);
CF_IMPORT(cf_mqtt_publish) int    cf_mqtt_publish(const char *t, int tn, const uint8_t *p, int pn, int retain);
CF_IMPORT(cf_mqtt_subscribe) int  cf_mqtt_subscribe(const char *t, int tn);
CF_IMPORT(cf_mqtt_poll)  int      cf_mqtt_poll(char *t, int tcap, uint8_t *p, int pcap, int *lens);
CF_IMPORT(cf_random)     uint32_t cf_random(void);
#ifdef __cplusplus
}
#endif
