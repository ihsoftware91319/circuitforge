// ESP32 keeps constants in flash transparently; these are the usual compatibility macros.
#pragma once
#include <string.h>
#define PROGMEM
#define PGM_P const char *
#define PSTR(s) (s)
#define pgm_read_byte(a) (*(const uint8_t *)(a))
#define pgm_read_word(a) (*(const uint16_t *)(a))
#define pgm_read_dword(a) (*(const uint32_t *)(a))
#define pgm_read_ptr(a) (*(void *const *)(a))
#define strcpy_P strcpy
#define strlen_P strlen
#define memcpy_P memcpy
