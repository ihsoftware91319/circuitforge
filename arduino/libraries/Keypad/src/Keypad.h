// Matrix keypad driver with the common "Keypad" library API (CircuitForge, MIT).
#pragma once
#include <Arduino.h>

#define makeKeymap(x) ((char*)x)
#define NO_KEY '\0'
typedef char KeypadEvent;
enum KeyState { IDLE, PRESSED, HOLD, RELEASED };

class Keypad {
public:
  Keypad(char *userKeymap, byte *row, byte *col, byte numRows, byte numCols);
  char getKey();
  char waitForKey();
  KeyState getState() { return state; }
  bool isPressed(char k) { return current == k && state != IDLE && state != RELEASED; }
  void setDebounceTime(uint16_t ms) { debounce = ms < 1 ? 1 : ms; }
  void setHoldTime(uint16_t ms) { holdTime = ms; }
  void addEventListener(void (*listener)(char)) { onEvent = listener; }
  byte numKeys() { return current ? 1 : 0; }
private:
  char scan();
  char *keymap; byte *rows; byte *cols; byte nRows, nCols;
  char current; KeyState state;
  uint16_t debounce, holdTime;
  unsigned long lastScan, pressedAt;
  void (*onEvent)(char);
};
