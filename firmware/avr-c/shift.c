// 74HC595 "Knight Rider" on a bar graph via Q1..Q7. SHCP = D8, STCP = D9, DS = D11.
#include <avr/io.h>
#include <util/delay.h>

#define SHCP PB0
#define STCP PB1
#define DS   PB3

static void shift_out(uint8_t v) {
    for (int8_t i = 7; i >= 0; i--) {             // MSB first: bit 7 ends up on Q7
        if (v & (1 << i)) PORTB |= 1 << DS; else PORTB &= ~(1 << DS);
        PORTB |= 1 << SHCP; PORTB &= ~(1 << SHCP);
    }
    PORTB |= 1 << STCP; PORTB &= ~(1 << STCP);    // latch to the outputs
}

int main(void) {
    DDRB |= (1 << DS) | (1 << SHCP) | (1 << STCP);
    for (;;) {
        for (uint8_t i = 1; i < 7; i++) { shift_out(1 << i); _delay_ms(80); }
        for (uint8_t i = 7; i > 1; i--) { shift_out(1 << i); _delay_ms(80); }
    }
}
