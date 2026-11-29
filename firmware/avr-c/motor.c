// Ramp a DC motor up and down with PWM on D9 through an NPN transistor.
#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= 1 << PB1;
    TCCR1A = (1 << COM1A1) | (1 << WGM10);   // 8-bit fast PWM on OC1A (D9)
    TCCR1B = (1 << WGM12) | (1 << CS11);
    for (;;) {
        for (uint16_t d = 0; d < 256; d += 5) { OCR1A = d; _delay_ms(40); }
        for (int16_t d = 255; d >= 0; d -= 5) { OCR1A = d; _delay_ms(40); }
    }
}
