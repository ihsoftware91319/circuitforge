// Read a DHT22 on D2 every 2 s and print it over serial.
#include <avr/io.h>
#include <util/delay.h>
#include <stdio.h>
#include "uart.h"

#define WAIT(cond) do { uint16_t t = 0; while (cond) if (++t > 2000) return -1; } while (0)

static int8_t dht_read(int16_t *temp10, uint16_t *hum10) {
    uint8_t d[5] = {0};
    DDRD |= 1 << PD2; PORTD &= ~(1 << PD2);   // start signal: pull low 2 ms
    _delay_ms(2);
    DDRD &= ~(1 << PD2);                      // release; the module pull-up takes it high
    WAIT(PIND & (1 << PD2));                  // sensor answers: low 80 us
    WAIT(!(PIND & (1 << PD2)));               //                 high 80 us
    WAIT(PIND & (1 << PD2));
    for (uint8_t i = 0; i < 40; i++) {
        WAIT(!(PIND & (1 << PD2)));           // 50 us low gap
        _delay_us(40);                        // 26 us high = 0, 70 us high = 1
        if (PIND & (1 << PD2)) d[i / 8] |= 1 << (7 - i % 8);
        WAIT(PIND & (1 << PD2));
    }
    if ((uint8_t)(d[0] + d[1] + d[2] + d[3]) != d[4]) return -2;
    *hum10 = (d[0] << 8) | d[1];
    int16_t t = ((d[2] & 0x7F) << 8) | d[3];
    *temp10 = (d[2] & 0x80) ? -t : t;
    return 0;
}

int main(void) {
    char buf[48];
    uart_init();
    _delay_ms(100);
    for (;;) {
        int16_t t; uint16_t h;
        int8_t r = dht_read(&t, &h);
        if (r == 0) {
            int16_t ta = t < 0 ? -t : t;
            snprintf(buf, sizeof buf, "Temp: %s%d.%d C  Humidity: %u.%u %%\r\n", t < 0 ? "-" : "", ta / 10, ta % 10, h / 10, h % 10);
        } else snprintf(buf, sizeof buf, "DHT22 error %d\r\n", r);
        uart_puts(buf);
        _delay_ms(2000);
    }
}
