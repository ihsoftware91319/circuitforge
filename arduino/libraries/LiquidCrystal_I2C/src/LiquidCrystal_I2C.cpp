// HD44780 LCD behind a PCF8574 I2C backpack (ProtoSim IoT, MIT).
// Backpack wiring: P0 = RS, P1 = RW, P2 = EN, P3 = backlight, P4..P7 = D4..D7.
#include "LiquidCrystal_I2C.h"

#define RS 0x01
#define EN 0x04
#define BL 0x08

LiquidCrystal_I2C::LiquidCrystal_I2C(uint8_t addr, uint8_t cols, uint8_t rows) : _addr(addr), _cols(cols), _rows(rows), _bl(BL), _ctrl(0x04), _mode(0x02) {}

void LiquidCrystal_I2C::init() { begin(); }
void LiquidCrystal_I2C::begin(uint8_t cols, uint8_t rows) {
  if (cols) _cols = cols;
  if (rows) _rows = rows;
  Wire.begin();
  delay(50);
  expander(0);
  delay(1000);
  write4(0x30); delayMicroseconds(4500);
  write4(0x30); delayMicroseconds(4500);
  write4(0x30); delayMicroseconds(150);
  write4(0x20);                                   // 4-bit mode
  command(0x20 | (_rows > 1 ? 0x08 : 0));          // function set
  _ctrl = 0x04; display();
  clear();
  _mode = 0x02; command(0x04 | _mode);
  home();
}
void LiquidCrystal_I2C::clear() { command(0x01); delayMicroseconds(2000); }
void LiquidCrystal_I2C::home() { command(0x02); delayMicroseconds(2000); }
void LiquidCrystal_I2C::setCursor(uint8_t col, uint8_t row) {
  static const uint8_t off[] = {0x00, 0x40, 0x14, 0x54};
  if (row >= _rows) row = _rows - 1;
  command(0x80 | (col + off[row & 3]));
}
void LiquidCrystal_I2C::noDisplay() { _ctrl &= ~0x04; command(0x08 | _ctrl); }
void LiquidCrystal_I2C::display()   { _ctrl |= 0x04;  command(0x08 | _ctrl); }
void LiquidCrystal_I2C::noCursor()  { _ctrl &= ~0x02; command(0x08 | _ctrl); }
void LiquidCrystal_I2C::cursor()    { _ctrl |= 0x02;  command(0x08 | _ctrl); }
void LiquidCrystal_I2C::noBlink()   { _ctrl &= ~0x01; command(0x08 | _ctrl); }
void LiquidCrystal_I2C::blink()     { _ctrl |= 0x01;  command(0x08 | _ctrl); }
void LiquidCrystal_I2C::scrollDisplayLeft()  { command(0x18); }
void LiquidCrystal_I2C::scrollDisplayRight() { command(0x1C); }
void LiquidCrystal_I2C::leftToRight() { _mode |= 0x02; command(0x04 | _mode); }
void LiquidCrystal_I2C::rightToLeft() { _mode &= ~0x02; command(0x04 | _mode); }
void LiquidCrystal_I2C::autoscroll()  { _mode |= 0x01; command(0x04 | _mode); }
void LiquidCrystal_I2C::noAutoscroll(){ _mode &= ~0x01; command(0x04 | _mode); }
void LiquidCrystal_I2C::backlight()   { _bl = BL; expander(0); }
void LiquidCrystal_I2C::noBacklight() { _bl = 0; expander(0); }
void LiquidCrystal_I2C::createChar(uint8_t loc, uint8_t map[]) { command(0x40 | ((loc & 7) << 3)); for (uint8_t i = 0; i < 8; i++) write(map[i]); }
void LiquidCrystal_I2C::command(uint8_t v) { send(v, 0); }
size_t LiquidCrystal_I2C::write(uint8_t v) { send(v, RS); return 1; }

void LiquidCrystal_I2C::send(uint8_t v, uint8_t mode) { write4((v & 0xF0) | mode); write4(((v << 4) & 0xF0) | mode); }
void LiquidCrystal_I2C::write4(uint8_t d) {
  expander(d);
  expander(d | EN); delayMicroseconds(1);
  expander(d & ~EN); delayMicroseconds(50);
}
void LiquidCrystal_I2C::expander(uint8_t d) { Wire.beginTransmission(_addr); Wire.write(d | _bl); Wire.endTransmission(); }
