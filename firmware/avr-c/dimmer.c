// Potentiometer on A0 sets the PWM brightness of the LED on D9 and is printed over serial.
#include <avr/io.h>
#include <stdio.h>
#include <util/delay.h>

static void uart_init(void) {
    UBRR0 = 103;                                   // 9600 baud @ 16 MHz
    UCSR0B = (1 << TXEN0) | (1 << RXEN0);
    UCSR0C = (1 << UCSZ01) | (1 << UCSZ00);
}
static void uart_puts(const char *s) {
    while (*s) { while (!(UCSR0A & (1 << UDRE0))); UDR0 = *s++; }
}
static uint16_t adc_read(uint8_t ch) {
    ADMUX = (1 << REFS0) | ch;
    ADCSRA = (1 << ADEN) | (1 << ADSC) | 7;        // enable, start, /128
    while (ADCSRA & (1 << ADSC));
    return ADC;
}

int main(void) {
    char buf[32];
    uart_init();
    DDRB |= (1 << PB1);                            // D9 = OC1A
    TCCR1A = (1 << COM1A1) | (1 << WGM10);         // fast PWM 8-bit
    TCCR1B = (1 << WGM12) | (1 << CS11);           // prescaler 8
    while (1) {
        uint16_t v = adc_read(0);
        OCR1A = v >> 2;
        snprintf(buf, sizeof buf, "A0=%u  duty=%u%%\r\n", v, (unsigned)(v * 100UL / 1023));
        uart_puts(buf);
        _delay_ms(100);
    }
}
