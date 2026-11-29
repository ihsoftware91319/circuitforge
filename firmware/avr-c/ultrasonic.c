// HC-SR04: TRIG = D8, ECHO = D9. Prints the distance every 250 ms.
#include <avr/io.h>
#include <util/delay.h>
#include <stdio.h>
#include "uart.h"

static int16_t measure_cm(void) {
    PORTB |= 1 << PB0; _delay_us(10); PORTB &= ~(1 << PB0);    // 10 us trigger
    uint32_t guard = 0;
    while (!(PINB & (1 << PB1))) if (++guard > 60000) return -1;  // wait for echo
    TCNT1 = 0; TCCR1B = 1 << CS11;                              // timer1 @ 0.5 us/tick
    while ((PINB & (1 << PB1)) && TCNT1 < 60000);
    uint16_t ticks = TCNT1; TCCR1B = 0;
    return (ticks / 2) / 58;
}

int main(void) {
    char buf[32];
    uart_init();
    DDRB |= 1 << PB0; DDRB &= ~(1 << PB1);
    TCCR1A = 0;
    for (;;) {
        int16_t cm = measure_cm();
        if (cm < 0) uart_puts("Out of range\r\n");
        else { snprintf(buf, sizeof buf, "Distance: %d cm\r\n", cm); uart_puts(buf); }
        _delay_ms(250);
    }
}
