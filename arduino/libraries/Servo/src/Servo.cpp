// Servo-compatible driver using Timer1 compare interrupts (ProtoSim IoT, MIT).
// Timer1 runs freely at 0.5 us/tick; the COMPA interrupt raises one servo pin at a time,
// lowers it after its pulse width, then moves to the next. The frame is padded to 20 ms.
#include "Servo.h"
#include <avr/interrupt.h>

struct Channel { uint8_t pin; volatile uint16_t ticks; bool active; };
static Channel ch[MAX_SERVOS];
static uint8_t count = 0;
static volatile int8_t current = -1;

#define US_TO_TICKS(us) ((uint16_t)((us) * 2))
#define TICKS_TO_US(t)  ((t) / 2)
#define SERVO_MIN(i)    (MIN_PULSE_WIDTH - minAdj * 4)
#define SERVO_MAX(i)    (MAX_PULSE_WIDTH - maxAdj * 4)

static void timerStart() {
  TCCR1A = 0; TCCR1B = (1 << CS11);   // normal mode, /8 -> 0.5 us
  TCNT1 = 0; OCR1A = US_TO_TICKS(100);
  TIFR1 = (1 << OCF1A); TIMSK1 |= (1 << OCIE1A);
}

ISR(TIMER1_COMPA_vect) {
  if (current < 0) TCNT1 = 0;                       // start of frame
  else if (current < count && ch[current].active) digitalWrite(ch[current].pin, LOW);
  current++;
  if (current < count) {
    OCR1A = TCNT1 + ch[current].ticks;
    if (ch[current].active) digitalWrite(ch[current].pin, HIGH);
  } else {
    uint16_t frame = US_TO_TICKS(REFRESH_INTERVAL);
    OCR1A = (TCNT1 + 8 < frame) ? frame : TCNT1 + 8;
    current = -1;
  }
}

Servo::Servo() : minAdj(0), maxAdj(0) {
  if (count < MAX_SERVOS) { index = count++; ch[index].ticks = US_TO_TICKS(DEFAULT_PULSE_WIDTH); ch[index].active = false; }
  else index = INVALID_SERVO;
}
uint8_t Servo::attach(int pin) { return attach(pin, MIN_PULSE_WIDTH, MAX_PULSE_WIDTH); }
uint8_t Servo::attach(int pin, int mn, int mx) {
  if (index == INVALID_SERVO) return INVALID_SERVO;
  pinMode(pin, OUTPUT); digitalWrite(pin, LOW);
  ch[index].pin = pin;
  minAdj = (MIN_PULSE_WIDTH - mn) / 4; maxAdj = (MAX_PULSE_WIDTH - mx) / 4;
  bool first = true;
  for (uint8_t i = 0; i < count; i++) if (ch[i].active) first = false;
  ch[index].active = true;
  if (first) timerStart();
  return index;
}
void Servo::detach() { if (index != INVALID_SERVO) ch[index].active = false; }
void Servo::write(int v) {
  if (v < MIN_PULSE_WIDTH) { v = constrain(v, 0, 180); v = map(v, 0, 180, SERVO_MIN(index), SERVO_MAX(index)); }
  writeMicroseconds(v);
}
void Servo::writeMicroseconds(int us) {
  if (index == INVALID_SERVO) return;
  us = constrain(us, SERVO_MIN(index), SERVO_MAX(index));
  uint8_t s = SREG; cli(); ch[index].ticks = US_TO_TICKS(us); SREG = s;
}
int Servo::readMicroseconds() { return index == INVALID_SERVO ? 0 : TICKS_TO_US(ch[index].ticks); }
int Servo::read() { return map(readMicroseconds() + 1, SERVO_MIN(index), SERVO_MAX(index), 0, 180); }
bool Servo::attached() { return index != INVALID_SERVO && ch[index].active; }
