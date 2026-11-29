// Sweep a servo on D9 (OC1A) with a 50 Hz hardware PWM: 0.5 ms .. 2.5 ms pulses.
#include <avr/io.h>
#include <util/delay.h>

static void servo_write(uint8_t deg) { OCR1A = 1000 + (uint32_t)deg * 4000 / 180; }  // 0.5 us ticks

int main(void) {
    DDRB |= 1 << PB1;
    TCCR1A = (1 << COM1A1) | (1 << WGM11);                // fast PWM, TOP = ICR1
    TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS11);   // prescaler 8
    ICR1 = 39999;                                         // 20 ms period
    for (;;) {
        for (uint8_t a = 0; a < 180; a += 2) { servo_write(a); _delay_ms(20); }
        for (uint8_t a = 180; a > 0; a -= 2) { servo_write(a); _delay_ms(20); }
    }
}
