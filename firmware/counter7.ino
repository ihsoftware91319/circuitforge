// Count 0-9 on a common-cathode 7-segment display.
//                  a  b  c  d  e  f  g
const int SEG[7] = {9, 10, 7, 5, 4, 3, 2};
const byte DIGITS[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};

void showDigit(int n) {
  for (int s = 0; s < 7; s++) digitalWrite(SEG[s], (DIGITS[n] >> s) & 1);
}

void setup() {
  for (int s = 0; s < 7; s++) pinMode(SEG[s], OUTPUT);
}

void loop() {
  for (int n = 0; n < 10; n++) {
    showDigit(n);
    delay(500);
  }
}
