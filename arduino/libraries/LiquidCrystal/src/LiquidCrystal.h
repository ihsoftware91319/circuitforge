// LiquidCrystal-compatible HD44780 driver (ProtoSim IoT, MIT).
#pragma once
#include <Arduino.h>
#include <Print.h>

#define LCD_5x10DOTS 0x04
#define LCD_5x8DOTS  0x00

class LiquidCrystal : public Print {
public:
  LiquidCrystal(uint8_t rs, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7);
  LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7);
  LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7);
  LiquidCrystal(uint8_t rs, uint8_t enable, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7);

  void begin(uint8_t cols, uint8_t rows, uint8_t charsize = LCD_5x8DOTS);
  void clear();
  void home();
  void noDisplay(); void display();
  void noBlink();   void blink();
  void noCursor();  void cursor();
  void scrollDisplayLeft(); void scrollDisplayRight();
  void leftToRight(); void rightToLeft();
  void autoscroll();  void noAutoscroll();
  void setRowOffsets(int row0, int row1, int row2, int row3);
  void createChar(uint8_t location, uint8_t charmap[]);
  void setCursor(uint8_t col, uint8_t row);
  virtual size_t write(uint8_t value);
  void command(uint8_t value);
  using Print::write;

private:
  void init(uint8_t eightbit, uint8_t rs, uint8_t rw, uint8_t enable, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7);
  void send(uint8_t value, uint8_t mode);
  void writeBits(uint8_t value, uint8_t count);
  void pulseEnable();
  uint8_t _rs, _rw, _en, _data[8], _eight;
  uint8_t _func, _ctrl, _mode, _rows, _offsets[4];
};
