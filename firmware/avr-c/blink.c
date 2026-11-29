// Blink the LED on D13 (PB5) twice a second.
#include <avr/io.h>
#include <util/delay.h>

int main(void) {
    DDRB |= (1 << PB5);          // D13 as output
    while (1) {
        PORTB ^= (1 << PB5);     // toggle
        _delay_ms(500);
    }
}
