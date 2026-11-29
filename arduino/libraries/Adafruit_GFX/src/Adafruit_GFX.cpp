// Graphics core with the commonly used Adafruit_GFX API (ProtoSim IoT, MIT).
#include "Adafruit_GFX.h"
#include "cf_font5x7.h"

#define SWAP(a, b) { int16_t t = a; a = b; b = t; }

Adafruit_GFX::Adafruit_GFX(int16_t w, int16_t h)
  : WIDTH(w), HEIGHT(h), _width(w), _height(h), cursor_x(0), cursor_y(0), textcolor(0xFFFF), textbgcolor(0xFFFF), textsize(1), rotation(0), wrap(true) {}

void Adafruit_GFX::setRotation(uint8_t r) {
  rotation = r & 3;
  if (rotation & 1) { _width = HEIGHT; _height = WIDTH; } else { _width = WIDTH; _height = HEIGHT; }
}

void Adafruit_GFX::drawLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color) {
  bool steep = abs(y1 - y0) > abs(x1 - x0);
  if (steep) { SWAP(x0, y0); SWAP(x1, y1); }
  if (x0 > x1) { SWAP(x0, x1); SWAP(y0, y1); }
  int16_t dx = x1 - x0, dy = abs(y1 - y0), err = dx / 2, ystep = y0 < y1 ? 1 : -1;
  for (; x0 <= x1; x0++) {
    if (steep) drawPixel(y0, x0, color); else drawPixel(x0, y0, color);
    err -= dy;
    if (err < 0) { y0 += ystep; err += dx; }
  }
}
void Adafruit_GFX::drawFastVLine(int16_t x, int16_t y, int16_t h, uint16_t c) { for (int16_t i = 0; i < h; i++) drawPixel(x, y + i, c); }
void Adafruit_GFX::drawFastHLine(int16_t x, int16_t y, int16_t w, uint16_t c) { for (int16_t i = 0; i < w; i++) drawPixel(x + i, y, c); }
void Adafruit_GFX::fillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t c) { for (int16_t i = x; i < x + w; i++) drawFastVLine(i, y, h, c); }
void Adafruit_GFX::fillScreen(uint16_t c) { fillRect(0, 0, _width, _height, c); }
void Adafruit_GFX::drawRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t c) {
  drawFastHLine(x, y, w, c); drawFastHLine(x, y + h - 1, w, c); drawFastVLine(x, y, h, c); drawFastVLine(x + w - 1, y, h, c);
}

void Adafruit_GFX::drawCircle(int16_t x0, int16_t y0, int16_t r, uint16_t c) {
  int16_t f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r;
  drawPixel(x0, y0 + r, c); drawPixel(x0, y0 - r, c); drawPixel(x0 + r, y0, c); drawPixel(x0 - r, y0, c);
  while (x < y) {
    if (f >= 0) { y--; ddy += 2; f += ddy; }
    x++; ddx += 2; f += ddx;
    drawPixel(x0 + x, y0 + y, c); drawPixel(x0 - x, y0 + y, c); drawPixel(x0 + x, y0 - y, c); drawPixel(x0 - x, y0 - y, c);
    drawPixel(x0 + y, y0 + x, c); drawPixel(x0 - y, y0 + x, c); drawPixel(x0 + y, y0 - x, c); drawPixel(x0 - y, y0 - x, c);
  }
}
void Adafruit_GFX::circleHelper(int16_t x0, int16_t y0, int16_t r, uint8_t corners, uint16_t c) {
  int16_t f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r;
  while (x < y) {
    if (f >= 0) { y--; ddy += 2; f += ddy; }
    x++; ddx += 2; f += ddx;
    if (corners & 4) { drawPixel(x0 + x, y0 + y, c); drawPixel(x0 + y, y0 + x, c); }
    if (corners & 2) { drawPixel(x0 + x, y0 - y, c); drawPixel(x0 + y, y0 - x, c); }
    if (corners & 8) { drawPixel(x0 - y, y0 + x, c); drawPixel(x0 - x, y0 + y, c); }
    if (corners & 1) { drawPixel(x0 - y, y0 - x, c); drawPixel(x0 - x, y0 - y, c); }
  }
}
void Adafruit_GFX::fillCircle(int16_t x0, int16_t y0, int16_t r, uint16_t c) { drawFastVLine(x0, y0 - r, 2 * r + 1, c); fillCircleHelper(x0, y0, r, 3, 0, c); }
void Adafruit_GFX::fillCircleHelper(int16_t x0, int16_t y0, int16_t r, uint8_t corners, int16_t delta, uint16_t c) {
  int16_t f = 1 - r, ddx = 1, ddy = -2 * r, x = 0, y = r, px = x, py = y;
  delta++;
  while (x < y) {
    if (f >= 0) { y--; ddy += 2; f += ddy; }
    x++; ddx += 2; f += ddx;
    if (x < y + 1) { if (corners & 1) drawFastVLine(x0 + x, y0 - y, 2 * y + delta, c); if (corners & 2) drawFastVLine(x0 - x, y0 - y, 2 * y + delta, c); }
    if (y != py) { if (corners & 1) drawFastVLine(x0 + py, y0 - px, 2 * px + delta, c); if (corners & 2) drawFastVLine(x0 - py, y0 - px, 2 * px + delta, c); py = y; }
    px = x;
  }
}
void Adafruit_GFX::drawRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t c) {
  drawFastHLine(x + r, y, w - 2 * r, c); drawFastHLine(x + r, y + h - 1, w - 2 * r, c);
  drawFastVLine(x, y + r, h - 2 * r, c); drawFastVLine(x + w - 1, y + r, h - 2 * r, c);
  circleHelper(x + r, y + r, r, 1, c); circleHelper(x + w - r - 1, y + r, r, 2, c);
  circleHelper(x + w - r - 1, y + h - r - 1, r, 4, c); circleHelper(x + r, y + h - r - 1, r, 8, c);
}
void Adafruit_GFX::fillRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t c) {
  fillRect(x + r, y, w - 2 * r, h, c);
  fillCircleHelper(x + w - r - 1, y + r, r, 1, h - 2 * r - 1, c);
  fillCircleHelper(x + r, y + r, r, 2, h - 2 * r - 1, c);
}
void Adafruit_GFX::drawTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t c) {
  drawLine(x0, y0, x1, y1, c); drawLine(x1, y1, x2, y2, c); drawLine(x2, y2, x0, y0, c);
}
void Adafruit_GFX::fillTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t c) {
  if (y0 > y1) { SWAP(y0, y1); SWAP(x0, x1); }
  if (y1 > y2) { SWAP(y2, y1); SWAP(x2, x1); }
  if (y0 > y1) { SWAP(y0, y1); SWAP(x0, x1); }
  for (int16_t y = y0; y <= y2; y++) {
    int16_t xa = y2 == y0 ? x0 : x0 + (int32_t)(x2 - x0) * (y - y0) / (y2 - y0);
    int16_t xb = y < y1 ? (y1 == y0 ? x0 : x0 + (int32_t)(x1 - x0) * (y - y0) / (y1 - y0))
                        : (y2 == y1 ? x1 : x1 + (int32_t)(x2 - x1) * (y - y1) / (y2 - y1));
    if (xa > xb) SWAP(xa, xb);
    drawFastHLine(xa, y, xb - xa + 1, c);
  }
}
void Adafruit_GFX::drawBitmap(int16_t x, int16_t y, const uint8_t bitmap[], int16_t w, int16_t h, uint16_t c) {
  int16_t bw = (w + 7) / 8;
  for (int16_t j = 0; j < h; j++) for (int16_t i = 0; i < w; i++)
    if (pgm_read_byte(&bitmap[j * bw + i / 8]) & (128 >> (i & 7))) drawPixel(x + i, y + j, c);
}
void Adafruit_GFX::drawBitmap(int16_t x, int16_t y, const uint8_t bitmap[], int16_t w, int16_t h, uint16_t c, uint16_t bg) {
  int16_t bw = (w + 7) / 8;
  for (int16_t j = 0; j < h; j++) for (int16_t i = 0; i < w; i++)
    drawPixel(x + i, y + j, (pgm_read_byte(&bitmap[j * bw + i / 8]) & (128 >> (i & 7))) ? c : bg);
}

void Adafruit_GFX::drawChar(int16_t x, int16_t y, unsigned char ch, uint16_t color, uint16_t bg, uint8_t size) {
  if (x >= _width || y >= _height || x + 6 * size - 1 < 0 || y + 8 * size - 1 < 0) return;
  if (ch < 32 || ch > 126) ch = '?';
  for (int8_t i = 0; i < 6; i++) {
    uint8_t line = i < 5 ? pgm_read_byte(&cf_font5x7[(ch - 32) * 5 + i]) : 0;
    for (int8_t j = 0; j < 8; j++, line >>= 1) {
      if (line & 1) { if (size == 1) drawPixel(x + i, y + j, color); else fillRect(x + i * size, y + j * size, size, size, color); }
      else if (bg != color) { if (size == 1) drawPixel(x + i, y + j, bg); else fillRect(x + i * size, y + j * size, size, size, bg); }
    }
  }
}

size_t Adafruit_GFX::write(uint8_t c) {
  if (c == '\n') { cursor_x = 0; cursor_y += textsize * 8; }
  else if (c != '\r') {
    if (wrap && cursor_x + textsize * 6 > _width) { cursor_x = 0; cursor_y += textsize * 8; }
    drawChar(cursor_x, cursor_y, c, textcolor, textbgcolor, textsize);
    cursor_x += textsize * 6;
  }
  return 1;
}

void Adafruit_GFX::getTextBounds(const char *s, int16_t x, int16_t y, int16_t *x1, int16_t *y1, uint16_t *w, uint16_t *h) {
  int16_t cx = x, cy = y, maxx = x, maxy = y;
  for (; *s; s++) {
    if (*s == '\n') { cx = x; cy += textsize * 8; continue; }
    if (wrap && cx + textsize * 6 > _width) { cx = x; cy += textsize * 8; }
    cx += textsize * 6;
    if (cx > maxx) maxx = cx;
    if (cy + textsize * 8 > maxy) maxy = cy + textsize * 8;
  }
  *x1 = x; *y1 = y; *w = maxx - x; *h = maxy - y;
}
