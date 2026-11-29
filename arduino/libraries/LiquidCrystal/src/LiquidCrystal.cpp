// LiquidCrystal-compatible HD44780 driver (CircuitForge, MIT).
#include "LiquidCrystal.h"

enum { CLEAR = 0x01, HOME = 0x02, ENTRY = 0x04, CONTROL = 0x08, SHIFT = 0x10, FUNC = 0x20, CGRAM = 0x40, DDRAM = 0x80 };
enum { ENTRY_LEFT = 0x02, ENTRY_SHIFT = 0x01, DISPLAY_ON = 0x04, CURSOR_ON = 0x02, BLINK_ON = 0x01, MOVE_DISPLAY = 0x08, MOVE_RIGHT = 0x04, EIGHT_BIT = 0x10, TWO_LINE = 0x08 };

LiquidCrystal::LiquidCrystal(uint8_t rs, uint8_t en, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { init(1, rs, 255, en, d0, d1, d2, d3, d4, d5, d6, d7); }
LiquidCrystal::LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t en, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { init(1, rs, rw, en, d0, d1, d2, d3, d4, d5, d6, d7); }
LiquidCrystal::LiquidCrystal(uint8_t rs, uint8_t rw, uint8_t en, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { init(0, rs, rw, en, d4, d5, d6, d7, 0, 0, 0, 0); }
LiquidCrystal::LiquidCrystal(uint8_t rs, uint8_t en, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) { init(0, rs, 255, en, d4, d5, d6, d7, 0, 0, 0, 0); }

void LiquidCrystal::init(uint8_t eight, uint8_t rs, uint8_t rw, uint8_t en, uint8_t d0, uint8_t d1, uint8_t d2, uint8_t d3, uint8_t d4, uint8_t d5, uint8_t d6, uint8_t d7) {
  _rs = rs; _rw = rw; _en = en; _eight = eight;
  uint8_t d[8] = {d0, d1, d2, d3, d4, d5, d6, d7};
  for (uint8_t i = 0; i < 8; i++) _data[i] = d[i];
  _func = eight ? EIGHT_BIT : 0;
  begin(16, 1);
}

void LiquidCrystal::begin(uint8_t cols, uint8_t rows, uint8_t charsize) {
  _rows = rows;
  if (rows > 1) _func |= TWO_LINE;
  if (charsize && rows == 1) _func |= LCD_5x10DOTS;
  setRowOffsets(0x00, 0x40, 0x00 + cols, 0x40 + cols);
  pinMode(_rs, OUTPUT);
  if (_rw != 255) { pinMode(_rw, OUTPUT); digitalWrite(_rw, LOW); }
  pinMode(_en, OUTPUT);
  for (uint8_t i = 0; i < (_eight ? 8 : 4); i++) pinMode(_data[i], OUTPUT);
  delayMicroseconds(50000);                    // power-on wait
  digitalWrite(_rs, LOW); digitalWrite(_en, LOW);
  if (!_eight) {                               // datasheet "initialisation by instruction", 4-bit
    writeBits(0x03, 4); delayMicroseconds(4500);
    writeBits(0x03, 4); delayMicroseconds(4500);
    writeBits(0x03, 4); delayMicroseconds(150);
    writeBits(0x02, 4);
  } else {
    command(FUNC | _func); delayMicroseconds(4500);
    command(FUNC | _func); delayMicroseconds(150);
    command(FUNC | _func);
  }
  command(FUNC | _func);
  _ctrl = DISPLAY_ON; display();
  clear();
  _mode = ENTRY_LEFT; command(ENTRY | _mode);
}

void LiquidCrystal::setRowOffsets(int r0, int r1, int r2, int r3) { _offsets[0] = r0; _offsets[1] = r1; _offsets[2] = r2; _offsets[3] = r3; }
void LiquidCrystal::clear() { command(CLEAR); delayMicroseconds(2000); }
void LiquidCrystal::home() { command(HOME); delayMicroseconds(2000); }
void LiquidCrystal::setCursor(uint8_t col, uint8_t row) {
  if (row >= 4) row = 3;
  if (row >= _rows) row = _rows - 1;
  command(DDRAM | (col + _offsets[row]));
}
void LiquidCrystal::noDisplay() { _ctrl &= ~DISPLAY_ON; command(CONTROL | _ctrl); }
void LiquidCrystal::display()   { _ctrl |= DISPLAY_ON;  command(CONTROL | _ctrl); }
void LiquidCrystal::noCursor()  { _ctrl &= ~CURSOR_ON;  command(CONTROL | _ctrl); }
void LiquidCrystal::cursor()    { _ctrl |= CURSOR_ON;   command(CONTROL | _ctrl); }
void LiquidCrystal::noBlink()   { _ctrl &= ~BLINK_ON;   command(CONTROL | _ctrl); }
void LiquidCrystal::blink()     { _ctrl |= BLINK_ON;    command(CONTROL | _ctrl); }
void LiquidCrystal::scrollDisplayLeft()  { command(SHIFT | MOVE_DISPLAY); }
void LiquidCrystal::scrollDisplayRight() { command(SHIFT | MOVE_DISPLAY | MOVE_RIGHT); }
void LiquidCrystal::leftToRight()  { _mode |= ENTRY_LEFT;   command(ENTRY | _mode); }
void LiquidCrystal::rightToLeft()  { _mode &= ~ENTRY_LEFT;  command(ENTRY | _mode); }
void LiquidCrystal::autoscroll()   { _mode |= ENTRY_SHIFT;  command(ENTRY | _mode); }
void LiquidCrystal::noAutoscroll() { _mode &= ~ENTRY_SHIFT; command(ENTRY | _mode); }
void LiquidCrystal::createChar(uint8_t loc, uint8_t map[]) {
  command(CGRAM | ((loc & 0x7) << 3));
  for (uint8_t i = 0; i < 8; i++) write(map[i]);
}
void LiquidCrystal::command(uint8_t v) { send(v, LOW); }
size_t LiquidCrystal::write(uint8_t v) { send(v, HIGH); return 1; }

void LiquidCrystal::send(uint8_t v, uint8_t mode) {
  digitalWrite(_rs, mode);
  if (_rw != 255) digitalWrite(_rw, LOW);
  if (_eight) writeBits(v, 8);
  else { writeBits(v >> 4, 4); writeBits(v, 4); }
}
void LiquidCrystal::writeBits(uint8_t v, uint8_t n) {
  for (uint8_t i = 0; i < n; i++) digitalWrite(_data[i], (v >> i) & 1);
  pulseEnable();
}
void LiquidCrystal::pulseEnable() {
  digitalWrite(_en, LOW);  delayMicroseconds(1);
  digitalWrite(_en, HIGH); delayMicroseconds(1);
  digitalWrite(_en, LOW);  delayMicroseconds(100);
}
