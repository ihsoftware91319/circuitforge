// Motion light: PIR on D2 switches a relay on D7 for 3 s after the last motion.
#include <avr/io.h>
#include <util/delay.h>
#include "uart.h"

int main(void) {
    uart_init();
    DDRD |= 1 << PD7; DDRD &= ~(1 << PD2);
    uint16_t hold = 0;
    for (;;) {
        if (PIND & (1 << PD2)) { if (!hold) uart_puts("Motion! Light ON\r\n"); hold = 300; }
        if (hold) { PORTD |= 1 << PD7; if (--hold == 0) uart_puts("Light OFF\r\n"); }
        else PORTD &= ~(1 << PD7);
        _delay_ms(10);
    }
}
