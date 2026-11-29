// 4x4 keypad. Rows R1..R4 = D2..D5 (driven low one at a time), columns C1..C4 = D6..D9 (pull-ups).
#include <avr/io.h>
#include <util/delay.h>
#include "uart.h"

static const char KEYS[4][4] = {{'1','2','3','A'},{'4','5','6','B'},{'7','8','9','C'},{'*','0','#','D'}};

static uint8_t column_low(uint8_t c) {
    if (c == 0) return !(PIND & (1 << PD6));
    if (c == 1) return !(PIND & (1 << PD7));
    if (c == 2) return !(PINB & (1 << PB0));
    return !(PINB & (1 << PB1));
}
static char scan(void) {
    for (uint8_t r = 0; r < 4; r++) {
        PORTD = (PORTD | 0x3C) & ~(1 << (PD2 + r));   // only row r low
        _delay_us(5);
        for (uint8_t c = 0; c < 4; c++) if (column_low(c)) return KEYS[r][c];
    }
    return 0;
}

int main(void) {
    uart_init();
    DDRD |= 0x3C;                                     // D2..D5 outputs
    PORTD |= (1 << PD6) | (1 << PD7); PORTB |= (1 << PB0) | (1 << PB1);  // column pull-ups
    uart_puts("Press a key...\r\n");
    char last = 0;
    for (;;) {
        char k = scan();
        if (k && k != last) { uart_puts("Key: "); uart_putc(k); uart_puts("\r\n"); }
        last = k;
        _delay_ms(10);
    }
}
