// Tests for the Arduino build pipeline (server/arduino.ts).
import { build, sketchToCpp } from '../server/arduino';
import { Simulator } from '../src/sim/engine';
import { PARTS } from '../src/parts';
import type { PartInst, Project } from '../src/model';

let pass = 0, fail = 0;
const check = (n: string, c: boolean, info = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n} ${info}`); c ? pass++ : fail++; };

// 1. functions used before they are defined (needs generated prototypes), custom struct types
{
  const r = await build(`struct Reading { int raw; };
void setup() { Serial.begin(9600); Serial.println(twice(21)); report(make(7)); }
void loop() {}
int twice(int x) { return x * 2; }
Reading make(int v) { Reading r; r.raw = v; return r; }
void report(Reading r) { Serial.print("raw="); Serial.println(r.raw); }
`);
  check('auto-prototypes incl. user struct types', r.ok, r.log.slice(0, 300));
  if (r.ok) {
    const p: Project = { name: 't', parts: [{ id: 'u', type: 'uno', ref: 'U1', x: 0, y: 0, rot: 0, props: {} }], wires: [], firmware: { source: '', hex: r.hex! } };
    const s = new Simulator(p, r.hex!); for (let i = 0; i < 10; i++) s.advance(10);
    check('…and it runs: prints 42 and raw=7', s.serial.includes('42') && s.serial.includes('raw=7'), JSON.stringify(s.serial));
  }
}
// 2. errors point at the user's line numbers
{
  const r = await build(`// line 1
void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH)
  delay(100);
}
`);
  const e = r.diagnostics.find(d => d.severity === 'error');
  check('syntax error reported on the right line', !r.ok && !!e && (e.line === 7 || e.line === 8), JSON.stringify(r.diagnostics));
}
{
  const r = await build(`void setup() { pinMod(13, OUTPUT); }\nvoid loop() {}\n`);
  const e = r.diagnostics.find(d => d.severity === 'error');
  check('typo pinMod -> error on line 1 mentioning pinMod', !!e && e.line === 1 && /pinMod/.test(e.message), e?.message);
}
{
  const r = await build(`void setup() { int unused = 3; }\nvoid loop() {}\n`);
  check('warnings surface but build succeeds', r.ok && r.diagnostics.some(d => d.severity === 'warning' && d.line === 1), JSON.stringify(r.diagnostics));
}
// 3. missing library gives a helpful message
{
  const r = await build(`#include <Adafruit_NeoPixel.h>\nvoid setup() {}\nvoid loop() {}\n`);
  check('missing library explains what is installed', !r.ok && /not available/.test(r.log) && /LiquidCrystal/.test(r.log), r.log.split('\n').slice(-2).join(' | '));
}
// 4. plain AVR C still works
{
  const r = await build(`#include <avr/io.h>\nint main(void) { DDRB = 1; for (;;) PORTB ^= 1; }\n`);
  check('plain AVR C (own main) compiles', r.ok && r.kind === 'c');
}
// 5. Wire / SPI / EEPROM / SoftwareSerial link
{
  const r = await build(`#include <Wire.h>
#include <SPI.h>
#include <EEPROM.h>
#include <SoftwareSerial.h>
SoftwareSerial soft(10, 11);
void setup() { Wire.begin(); SPI.begin(); EEPROM.write(0, 42); soft.begin(9600); }
void loop() {}
`);
  check('Wire, SPI, EEPROM, SoftwareSerial link', r.ok, r.log.slice(0, 300));
}
// 6. Nano board: analogRead(A6) through the real Arduino core
{
  const r = await build(`void setup() { Serial.begin(9600); }
void loop() { Serial.print("a6="); Serial.println(analogRead(A6)); delay(50); }`, 'nano');
  check('Nano sketch compiles (A6 defined)', r.ok, r.log.slice(0, 200));
  if (r.ok) {
    const parts: PartInst[] = [{ id: 'u', type: 'nano', ref: 'U1', x: 0, y: 0, rot: 0, props: {} }, { id: 'p', type: 'pot', ref: 'P', x: 0, y: 0, rot: 0, props: { ...PARTS.pot.defaults, position: 50 } }];
    const p: Project = { name: 't', parts, wires: [
      { id: 'a', a: { part: 'u', pin: '5V' }, b: { part: 'p', pin: 'vcc' } }, { id: 'b', a: { part: 'u', pin: 'GND1' }, b: { part: 'p', pin: 'gnd' } }, { id: 'c', a: { part: 'u', pin: 'A6' }, b: { part: 'p', pin: 'sig' } },
    ], firmware: { source: '', hex: r.hex! } };
    const s = new Simulator(p, r.hex!); for (let i = 0; i < 12; i++) s.advance(10);
    const m = /a6=(\d+)/.exec(s.serial);
    check('Nano analogRead(A6) ≈ 512 with pot at 50%', !!m && Math.abs(+m[1] - 511) < 4, m?.[0]);
  }
}
// 7. prototype generator leaves line numbers intact
{
  const cpp = sketchToCpp('#include <Servo.h>\nServo s;\nvoid setup() { f(); }\nvoid loop() {}\nvoid f() {}\n');
  check('generated code keeps #line mapping', /#line 3 "sketch\.ino"/.test(cpp) && /void f\(\);/.test(cpp), JSON.stringify(cpp.split('\n').slice(0, 8)));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
