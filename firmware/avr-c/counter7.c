// Count 0-9 on a common-cathode 7-segment display.
// a = D9, b = D10, c = D7, d = D5, e = D4, f = D3, g = D2
#include <avr/io.h>
#include <util/delay.h>

static const uint8_t DIGITS[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F}; // bit0 = a .. bit6 = g

static void seg(volatile uint8_t *port, uint8_t bit, uint8_t on) { if (on) *port |= 1 << bit; else *port &= ~(1 << bit); }

static void show(uint8_t n) {
    uint8_t s = DIGITS[n];
    seg(&PORTB, PB1, s & 0x01);  // a
    seg(&PORTB, PB2, s & 0x02);  // b
    seg(&PORTD, PD7, s & 0x04);  // c
    seg(&PORTD, PD5, s & 0x08);  // d
    seg(&PORTD, PD4, s & 0x10);  // e
    seg(&PORTD, PD3, s & 0x20);  // f
    seg(&PORTD, PD2, s & 0x40);  // g
}

int main(void) {
    DDRB |= (1 << PB1) | (1 << PB2);
    DDRD |= (1 << PD7) | (1 << PD5) | (1 << PD4) | (1 << PD3) | (1 << PD2);
    for (;;) for (uint8_t n = 0; n < 10; n++) { show(n); _delay_ms(500); }
}
