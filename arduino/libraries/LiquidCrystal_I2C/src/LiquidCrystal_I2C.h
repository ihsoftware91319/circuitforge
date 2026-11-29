// HD44780 LCD behind a PCF8574 I2C backpack, LiquidCrystal_I2C-compatible API (CircuitForge, MIT).
#pragma once
#include <Arduino.h>
#include <Print.h>
#include <Wire.h>

class LiquidCrystal_I2C : public Print {
public:
  LiquidCrystal_I2C(uint8_t addr, uint8_t cols, uint8_t rows);
  void init();
  void begin(uint8_t cols = 0, uint8_t rows = 0);
  void clear();
  void home();
  void setCursor(uint8_t col, uint8_t row);
  void noDisplay(); void display();
  void noCursor();  void cursor();
  void noBlink();   void blink();
  void scrollDisplayLeft(); void scrollDisplayRight();
  void leftToRight(); void rightToLeft();
  void autoscroll(); void noAutoscroll();
  void backlight(); void noBacklight();
  void setBacklight(uint8_t on) { on ? backlight() : noBacklight(); }
  void createChar(uint8_t location, uint8_t charmap[]);
  void command(uint8_t value);
  virtual size_t write(uint8_t value);
  using Print::write;
  // aliases found in older sketches
  void printstr(const char *s) { print(s); }
  void load_custom_character(uint8_t n, uint8_t *rows) { createChar(n, rows); }
private:
  void send(uint8_t value, uint8_t mode);
  void write4(uint8_t nibbleWithMode);
  void expander(uint8_t data);
  uint8_t _addr, _cols, _rows, _bl, _ctrl, _mode;
};
