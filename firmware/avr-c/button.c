// Button on D2 (internal pull-up, pressed = LOW) lights the LED on D13.
#include <avr/io.h>

int main(void) {
    DDRB |= (1 << PB5);          // D13 output
    DDRD &= ~(1 << PD2);         // D2 input
    PORTD |= (1 << PD2);         // enable pull-up
    while (1) {
        if (!(PIND & (1 << PD2))) PORTB |= (1 << PB5);
        else                      PORTB &= ~(1 << PB5);
    }
}
