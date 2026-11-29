// Minimal UART helpers shared by the examples (9600 baud @ 16 MHz).
#pragma once
#include <avr/io.h>
static void uart_init(void) { UBRR0 = 103; UCSR0B = (1 << TXEN0) | (1 << RXEN0); UCSR0C = (1 << UCSZ01) | (1 << UCSZ00); }
static void uart_putc(char c) { while (!(UCSR0A & (1 << UDRE0))); UDR0 = c; }
static void uart_puts(const char *s) { while (*s) uart_putc(*s++); }
