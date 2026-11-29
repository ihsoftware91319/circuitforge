// Traffic light: red = D7 (PD7), yellow = D10 (PB2), green = D13 (PB5).
#include <avr/io.h>
#include <util/delay.h>

static void lights(uint8_t red, uint8_t yellow, uint8_t green) {
    if (red)    PORTD |= (1 << PD7); else PORTD &= ~(1 << PD7);
    if (yellow) PORTB |= (1 << PB2); else PORTB &= ~(1 << PB2);
    if (green)  PORTB |= (1 << PB5); else PORTB &= ~(1 << PB5);
}
static void wait_ms(uint16_t ms) { while (ms--) _delay_ms(1); }

int main(void) {
    DDRD |= (1 << PD7);
    DDRB |= (1 << PB2) | (1 << PB5);
    while (1) {
        lights(1, 0, 0); wait_ms(2000);   // stop
        lights(0, 0, 1); wait_ms(2000);   // go
        lights(0, 1, 0); wait_ms(700);    // caution
    }
}
