// Matrix keypad driver (CircuitForge, MIT). Columns are driven LOW one at a time, rows read with pull-ups.
#include "Keypad.h"

Keypad::Keypad(char *km, byte *r, byte *c, byte nr, byte nc)
  : keymap(km), rows(r), cols(c), nRows(nr), nCols(nc), current(NO_KEY), state(IDLE), debounce(10), holdTime(500), lastScan(0), pressedAt(0), onEvent(0) {
  for (byte i = 0; i < nRows; i++) pinMode(rows[i], INPUT_PULLUP);
  for (byte i = 0; i < nCols; i++) pinMode(cols[i], INPUT);
}

char Keypad::scan() {
  char found = NO_KEY;
  for (byte c = 0; c < nCols; c++) {
    pinMode(cols[c], OUTPUT); digitalWrite(cols[c], LOW);
    for (byte r = 0; r < nRows; r++) if (!digitalRead(rows[r])) found = keymap[r * nCols + c];
    digitalWrite(cols[c], HIGH); pinMode(cols[c], INPUT);
  }
  return found;
}

char Keypad::getKey() {
  if (millis() - lastScan < debounce) return NO_KEY;
  lastScan = millis();
  char k = scan();
  char fired = NO_KEY;
  if (k != current) {
    if (current != NO_KEY) { state = RELEASED; if (onEvent) onEvent(current); }
    current = k;
    if (k != NO_KEY) { state = PRESSED; pressedAt = millis(); fired = k; if (onEvent) onEvent(k); }
    else state = IDLE;
  } else if (k != NO_KEY && state == PRESSED && millis() - pressedAt > holdTime) { state = HOLD; if (onEvent) onEvent(k); }
  return fired;
}

char Keypad::waitForKey() { char k; while ((k = getKey()) == NO_KEY) {} return k; }
