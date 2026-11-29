// SSD1306 OLED driver (I2C) with the commonly used Adafruit_SSD1306 API (ProtoSim IoT, MIT).
#include "Adafruit_SSD1306.h"
#include <stdlib.h>
#include <string.h>

Adafruit_SSD1306::Adafruit_SSD1306(uint8_t w, uint8_t h, TwoWire *twi, int8_t, uint32_t, uint32_t)
  : Adafruit_GFX(w, h), wire(twi), buffer(NULL), addr(0x3C) {}
Adafruit_SSD1306::~Adafruit_SSD1306() { if (buffer) free(buffer); }

void Adafruit_SSD1306::commands(const uint8_t *c, uint8_t n) {
  wire->beginTransmission(addr);
  wire->write((uint8_t)0x00);                 // Co = 0, D/C = 0: a stream of commands
  for (uint8_t i = 0; i < n; i++) wire->write(c[i]);
  wire->endTransmission();
}
void Adafruit_SSD1306::ssd1306_command(uint8_t c) { commands(&c, 1); }

bool Adafruit_SSD1306::begin(uint8_t vcs, uint8_t a, bool, bool periphBegin) {
  if (!buffer && !(buffer = (uint8_t *)malloc(WIDTH * ((HEIGHT + 7) / 8)))) return false;
  clearDisplay();
  addr = a;
  if (periphBegin) wire->begin();
  wire->beginTransmission(addr);
  if (wire->endTransmission() != 0) return false;   // nothing answered at that address
  const uint8_t init[] = {
    0xAE, 0xD5, 0x80, 0xA8, (uint8_t)(HEIGHT - 1), 0xD3, 0x00, 0x40,
    0x8D, (uint8_t)(vcs == SSD1306_EXTERNALVCC ? 0x10 : 0x14),
    0x20, 0x00,                                   // horizontal addressing
    0xA1, 0xC8,                                   // segment remap + COM scan reversed (upright)
    0xDA, (uint8_t)(HEIGHT == 32 ? 0x02 : 0x12),
    0x81, (uint8_t)(vcs == SSD1306_EXTERNALVCC ? 0x9F : 0xCF),
    0xD9, (uint8_t)(vcs == SSD1306_EXTERNALVCC ? 0x22 : 0xF1),
    0xDB, 0x40, 0xA4, 0xA6, 0x2E, 0xAF,
  };
  commands(init, sizeof init);
  return true;
}

void Adafruit_SSD1306::clearDisplay() { if (buffer) memset(buffer, 0, WIDTH * ((HEIGHT + 7) / 8)); }

void Adafruit_SSD1306::drawPixel(int16_t x, int16_t y, uint16_t color) {
  if (!buffer || x < 0 || y < 0 || x >= width() || y >= height()) return;
  switch (rotation) {
    case 1: { int16_t t = x; x = WIDTH - y - 1; y = t; break; }
    case 2: x = WIDTH - x - 1; y = HEIGHT - y - 1; break;
    case 3: { int16_t t = x; x = y; y = HEIGHT - t - 1; break; }
  }
  uint8_t *b = &buffer[x + (y / 8) * WIDTH], bit = 1 << (y & 7);
  if (color == SSD1306_WHITE) *b |= bit; else if (color == SSD1306_BLACK) *b &= ~bit; else *b ^= bit;
}
bool Adafruit_SSD1306::getPixel(int16_t x, int16_t y) {
  if (!buffer || x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return false;
  return buffer[x + (y / 8) * WIDTH] & (1 << (y & 7));
}

void Adafruit_SSD1306::display() {
  if (!buffer) return;
  const uint8_t win[] = {0x22, 0x00, 0xFF, 0x21, 0x00, (uint8_t)(WIDTH - 1)};
  commands(win, sizeof win);
  uint16_t n = WIDTH * ((HEIGHT + 7) / 8);
  uint8_t *p = buffer;
  while (n) {
    wire->beginTransmission(addr);
    wire->write((uint8_t)0x40);                 // D/C = 1: display data
    uint8_t chunk = n > 31 ? 31 : n;            // Wire's buffer is 32 bytes
    wire->write(p, chunk);
    wire->endTransmission();
    p += chunk; n -= chunk;
  }
}
void Adafruit_SSD1306::invertDisplay(bool i) { ssd1306_command(i ? 0xA7 : 0xA6); }
void Adafruit_SSD1306::dim(bool d) { const uint8_t c[] = {0x81, (uint8_t)(d ? 0 : 0xCF)}; commands(c, 2); }
