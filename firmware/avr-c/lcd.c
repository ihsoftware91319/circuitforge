// 16x2 LCD in 4-bit mode, LiquidCrystal wiring: RS=D12 E=D11 D4=D5 D5=D4 D6=D3 D7=D2.
#include <avr/io.h>
#include <util/delay.h>
#include <stdio.h>
#define RS PB4
#define EN PB3

static void pulse(void) { PORTB |= 1 << EN; _delay_us(1); PORTB &= ~(1 << EN); _delay_us(50); }
static void nibble(uint8_t n) {
    PORTD &= ~((1 << PD5) | (1 << PD4) | (1 << PD3) | (1 << PD2));
    if (n & 1) PORTD |= 1 << PD5;
    if (n & 2) PORTD |= 1 << PD4;
    if (n & 4) PORTD |= 1 << PD3;
    if (n & 8) PORTD |= 1 << PD2;
    pulse();
}
static void lcd_byte(uint8_t b, uint8_t rs) { if (rs) PORTB |= 1 << RS; else PORTB &= ~(1 << RS); nibble(b >> 4); nibble(b & 15); }
static void lcd_cmd(uint8_t c) { lcd_byte(c, 0); if (c < 4) _delay_ms(2); }
static void lcd_init(void) {
    DDRB |= (1 << RS) | (1 << EN);
    DDRD |= (1 << PD5) | (1 << PD4) | (1 << PD3) | (1 << PD2);
    _delay_ms(50);
    nibble(3); _delay_ms(5); nibble(3); _delay_us(150); nibble(3); nibble(2);  // into 4-bit mode
    lcd_cmd(0x28); lcd_cmd(0x0C); lcd_cmd(0x06); lcd_cmd(0x01);
}
static void lcd_at(uint8_t col, uint8_t row) { lcd_cmd(0x80 | (col + (row ? 0x40 : 0))); }
static void lcd_print(const char *s) { while (*s) lcd_byte(*s++, 1); }

int main(void) {
    char buf[17];
    uint16_t n = 0;
    lcd_init();
    lcd_at(0, 0); lcd_print("Hello, IoT!");
    for (;;) {
        snprintf(buf, sizeof buf, "Uptime: %us", n++);
        lcd_at(0, 1); lcd_print(buf);
        _delay_ms(1000);
    }
}
