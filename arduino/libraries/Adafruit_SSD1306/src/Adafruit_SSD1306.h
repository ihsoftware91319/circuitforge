// SSD1306 OLED driver (I2C) with the commonly used Adafruit_SSD1306 API (ProtoSim IoT, MIT).
#pragma once
#include <Adafruit_GFX.h>
#include <Wire.h>

#define SSD1306_BLACK   0
#define SSD1306_WHITE   1
#define SSD1306_INVERSE 2
#ifndef NO_ADAFRUIT_SSD1306_COLOR_COMPATIBILITY
#define BLACK   SSD1306_BLACK
#define WHITE   SSD1306_WHITE
#define INVERSE SSD1306_INVERSE
#endif
#define SSD1306_EXTERNALVCC  0x01
#define SSD1306_SWITCHCAPVCC 0x02

class Adafruit_SSD1306 : public Adafruit_GFX {
public:
  Adafruit_SSD1306(uint8_t w, uint8_t h, TwoWire *twi = &Wire, int8_t rst_pin = -1, uint32_t clkDuring = 400000UL, uint32_t clkAfter = 100000UL);
  ~Adafruit_SSD1306();
  bool begin(uint8_t switchvcc = SSD1306_SWITCHCAPVCC, uint8_t i2caddr = 0x3C, bool reset = true, bool periphBegin = true);
  void display();
  void clearDisplay();
  void invertDisplay(bool i);
  void dim(bool dim);
  void drawPixel(int16_t x, int16_t y, uint16_t color);
  bool getPixel(int16_t x, int16_t y);
  uint8_t *getBuffer() { return buffer; }
  void ssd1306_command(uint8_t c);
  void startscrollright(uint8_t, uint8_t) {}
  void startscrollleft(uint8_t, uint8_t) {}
  void stopscroll() {}
private:
  void commands(const uint8_t *c, uint8_t n);
  TwoWire *wire;
  uint8_t *buffer;
  uint8_t addr;
};
