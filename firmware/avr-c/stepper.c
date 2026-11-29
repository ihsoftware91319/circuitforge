// 28BYJ-48 via ULN2003: IN1..IN4 = D8..D11, half-step sequence, ~1 turn per 8 s.
#include <avr/io.h>
#include <util/delay.h>

static const uint8_t SEQ[8] = {0b1000, 0b1100, 0b0100, 0b0110, 0b0010, 0b0011, 0b0001, 0b1001};

static void coils(uint8_t p) {   // bit3 = IN1 ... bit0 = IN4
    uint8_t out = ((p >> 3) & 1) | (((p >> 2) & 1) << 1) | (((p >> 1) & 1) << 2) | ((p & 1) << 3);
    PORTB = (PORTB & 0xF0) | out;
}

int main(void) {
    DDRB |= 0x0F;
    for (uint8_t i = 0;; i = (i + 1) & 7) { coils(SEQ[i]); _delay_ms(2); }
}
