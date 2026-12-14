import { PARTS } from '../parts';
import { pinWorld, type PartInst, type Project, type Pt, type Rot } from '../model';

type PSpec = [id: string, type: string, x: number, y: number, rot?: Rot, props?: Record<string, any>];
/** ["part.pin", "part.pin", channel?] – a number routes the wire through that horizontal channel (y). */
type Pair = [string, string, (number | Pt[])?];

function build(name: string, specs: PSpec[], pairs: Pair[], source: string, hex: string): Project {
  const counters: Record<string, number> = {};
  const parts: PartInst[] = specs.map(([id, type, x, y, rot = 0, props = {}]) => {
    const def = PARTS[type];
    if (!def) throw new Error(`unknown part ${type}`);
    counters[def.prefix] = (counters[def.prefix] ?? 0) + 1;
    return { id, type, x, y, rot, ref: `${def.prefix}${counters[def.prefix]}`, props: { ...def.defaults, ...props } };
  });
  const at = (ref: string): Pt => {
    const [pid, pn] = ref.split('.');
    const part = parts.find(p => p.id === pid)!;
    const def = PARTS[part.type];
    const pin = def.pins.find(q => q.id === pn);
    if (!pin) throw new Error(`no pin ${ref}`);
    return pinWorld(part, def, pin);
  };
  const wires = pairs.map(([a, b, via], i) => {
    const [pa, na] = a.split('.'), [pb, nb] = b.split('.');
    at(b);
    const v = typeof via === 'number' ? [{ x: at(a).x, y: via }] : via;
    return { id: `w${i + 1}`, a: { part: pa, pin: na }, b: { part: pb, pin: nb }, ...(v ? { via: v } : {}) };
  });
  return { name, parts, wires, firmware: { source, hex, built: source } };
}

export interface ExampleInfo { id: string; title: string; blurb: string; make: (src: string, hex: string) => Project }

const UNO: PSpec = ['uno', 'uno', 100, 200];
const ESP: PSpec = ['esp', 'esp32', 100, 200];
// ESP32 header (board at 100,200): top row y=200 … D34 170, D32 210, GND1 370, VIN 390; bottom row y=320: D22 130, D21 190, D5 250, D4 310, D2 330, D15 350, GND2 370, 3V3 390
// Uno header geometry (with the board at 100,200): Dn at x = 120 + 20n, y = 200; GND at (420,200).

/** standard I2C wiring under the Uno: GND/5V/SDA/SCL in four bus channels */
const i2cWires = (dev: string, opts: { gnd?: string; vcc?: string } = {}): Pair[] => [
  [`${dev}.GND`, `uno.${opts.gnd ?? 'GND1'}`, 390], [`${dev}.VCC`, `uno.${opts.vcc ?? '5V'}`, 400],
  [`${dev}.SDA`, 'uno.A4', 410], [`${dev}.SCL`, 'uno.A5', 420],
];

export const EXAMPLES: ExampleInfo[] = [
  {
    id: 'blink', title: 'Blink', blurb: 'The classic: D13 → 220 Ω → LED.',
    make: (s, h) => build('Blink', [UNO, ['r1', 'resistor', 300, 90], ['led1', 'led', 410, 120]],
      [['uno.D13', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'uno.GND3']], s, h),
  },
  {
    id: 'button', title: 'Button + LED', blurb: 'Internal pull-up on D2; pressing the button lights D13.',
    make: (s, h) => build('Button + LED', [UNO, ['r1', 'resistor', 300, 90], ['led1', 'led', 410, 120], ['sw1', 'button', 140, 130, 90], ['gnd1', 'gnd', 150, 90, 180]],
      [['uno.D13', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'uno.GND3'], ['uno.D2', 'sw1.b'], ['sw1.a', 'gnd1.g']], s, h),
  },
  {
    id: 'dimmer', title: 'Potentiometer dimmer', blurb: 'Reads A0, PWM-dims the LED on D9 and prints values on serial.',
    make: (s, h) => build('Potentiometer dimmer', [
      UNO, ['r1', 'resistor', 260, 90], ['led1', 'led', 370, 90], ['gnd1', 'gnd', 370, 170],
      ['pot1', 'pot', 210, 420, 180, { position: 35 }], ['vcc1', 'vcc', 180, 400, 270], ['gnd2', 'gnd', 280, 400, 270],
    ], [['uno.D9', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'gnd1.g'], ['uno.A0', 'pot1.sig'], ['pot1.vcc', 'vcc1.v'], ['pot1.gnd', 'gnd2.g']], s, h),
  },
  {
    id: 'traffic', title: 'Traffic light', blurb: 'Three LEDs on D7 / D10 / D13 cycling red → green → yellow.',
    make: (s, h) => {
      const col = (n: string, x: number, color: string): PSpec[] => [[`r${n}`, 'resistor', x - 30, 150, 90], [`led${n}`, 'led', x - 10, 60, 180, { color }]];
      return build('Traffic light', [UNO, ...col('1', 260, 'red'), ...col('2', 320, 'yellow'), ...col('3', 380, 'green'), ['gnd1', 'gnd', 310, 20, 180]], [
        ['uno.D7', 'r1.b'], ['r1.a', 'led1.a'], ['led1.k', 'gnd1.g'],
        ['uno.D10', 'r2.b'], ['r2.a', 'led2.a'], ['led2.k', 'gnd1.g'],
        ['uno.D13', 'r3.b'], ['r3.a', 'led3.a'], ['led3.k', 'gnd1.g'],
      ], s, h);
    },
  },
  {
    id: 'lcd', title: 'LCD 16×2 hello', blurb: 'HD44780 in 4-bit mode (LiquidCrystal wiring 12, 11, 5, 4, 3, 2) with an uptime counter.',
    make: (s, h) => build('LCD 16×2 hello', [
      UNO, ['lcd1', 'lcd1602', 60, -60],
      ['g1', 'gnd', 60, 80], ['v1', 'vcc', 80, 80, 180], ['g2', 'gnd', 140, 80], ['v2', 'vcc', 340, 80, 180], ['g3', 'gnd', 360, 80],
    ], [
      ['lcd1.VSS', 'g1.g'], ['lcd1.VDD', 'v1.v'], ['lcd1.RW', 'g2.g'], ['lcd1.A', 'v2.v'], ['lcd1.K', 'g3.g'],
      ['lcd1.RS', 'uno.D12', 180], ['lcd1.E', 'uno.D11', 170],
      ['lcd1.D4', 'uno.D5', 120], ['lcd1.D5', 'uno.D4', 130], ['lcd1.D6', 'uno.D3', 140], ['lcd1.D7', 'uno.D2', 150],
    ], s, h),
  },
  {
    id: 'dht', title: 'DHT22 weather station', blurb: 'Real DHT22 single-wire protocol on D2; readings on the serial monitor. Change temp/humidity live.',
    make: (s, h) => build('DHT22 weather station', [UNO, ['dht1', 'dht22', 130, 60], ['v1', 'vcc', 130, 160, 180], ['g1', 'gnd', 170, 160]],
      [['dht1.DATA', 'uno.D2'], ['dht1.VCC', 'v1.v'], ['dht1.GND', 'g1.g']], s, h),
  },
  {
    id: 'ultrasonic', title: 'Ultrasonic distance', blurb: 'HC-SR04 on D8 (trig) / D9 (echo), timed with Timer1. Move the distance slider.',
    make: (s, h) => build('Ultrasonic distance', [UNO, ['us1', 'hcsr04', 230, 60], ['v1', 'vcc', 250, 140, 180], ['g1', 'gnd', 310, 140]],
      [['us1.TRIG', 'uno.D8'], ['us1.ECHO', 'uno.D9'], ['us1.VCC', 'v1.v'], ['us1.GND', 'g1.g']], s, h),
  },
  {
    id: 'servo', title: 'Servo sweep', blurb: '50 Hz hardware PWM on D9 sweeps an SG90 from 0° to 180°.',
    make: (s, h) => build('Servo sweep', [UNO, ['sv1', 'servo', 230, 80], ['g1', 'gnd', 230, 160], ['v1', 'vcc', 260, 160, 180]],
      [['sv1.SIG', 'uno.D9'], ['sv1.GND', 'g1.g'], ['sv1.VCC', 'v1.v']], s, h),
  },
  {
    id: 'shift', title: '74HC595 Knight Rider', blurb: 'Shift register on D8/D9/D11 driving a bar graph – 3 pins, 7 outputs.',
    make: (s, h) => build('74HC595 Knight Rider', [
      UNO, ['sr1', 'hc595', 230, 100, 180], ['bar1', 'bargraph', 210, 20, 180],
      ['gb', 'gnd', 300, -20, 180], ['gs', 'gnd', 210, 100, 90], ['go', 'gnd', 310, 170], ['vm', 'vcc', 250, 170, 180], ['vv', 'vcc', 370, 170, 180],
    ], [
      ['sr1.SHCP', 'uno.D8'], ['sr1.STCP', 'uno.D9'], ['sr1.DS', 'uno.D11'],
      ['sr1.VCC', 'vv.v'], ['sr1.MR', 'vm.v'], ['sr1.OE', 'go.g'], ['sr1.GND', 'gs.g'], ['bar1.k', 'gb.g'],
      ...[1, 2, 3, 4, 5, 6, 7].map(i => [`sr1.Q${i}`, `bar1.A${i + 1}`] as Pair),
    ], s, h),
  },
  {
    id: 'keypad', title: 'Keypad 4×4', blurb: 'Row/column scanning on D2–D9. Hold a key; it is printed on the serial monitor.',
    make: (s, h) => build('Keypad 4×4', [UNO, ['kp1', 'keypad', 150, 0]],
      ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'].map((p, i) => [`kp1.${p}`, `uno.D${i + 2}`] as Pair), s, h),
  },
  {
    id: 'counter7', title: '7-segment counter', blurb: 'Counts 0–9 on a common-cathode digit.',
    make: (s, h) => build('7-segment counter', [UNO, ['ds1', 'seg7', 190, 20], ['g1', 'gnd', 230, -30, 180]], [
      ['ds1.e', 'uno.D4'], ['ds1.d', 'uno.D5'], ['ds1.c', 'uno.D7'],
      ['ds1.a', 'uno.D9', [{ x: 260, y: 10 }, { x: 300, y: 10 }]], ['ds1.b', 'uno.D10', [{ x: 280, y: 0 }, { x: 320, y: 0 }]],
      ['ds1.f', 'uno.D3', [{ x: 220, y: 10 }, { x: 180, y: 10 }]], ['ds1.g', 'uno.D2', [{ x: 200, y: 0 }, { x: 160, y: 0 }]],
      ['ds1.com', 'g1.g'],
    ], s, h),
  },
  {
    id: 'stepper', title: 'Stepper motor', blurb: '28BYJ-48 + ULN2003 half-stepping on D8–D11.',
    make: (s, h) => build('Stepper motor', [UNO, ['m1', 'stepper', 270, 40], ['v1', 'vcc', 350, 150, 180], ['g1', 'gnd', 370, 150]],
      [['m1.IN1', 'uno.D8'], ['m1.IN2', 'uno.D9'], ['m1.IN3', 'uno.D10'], ['m1.IN4', 'uno.D11'], ['m1.VCC', 'v1.v'], ['m1.GND', 'g1.g']], s, h),
  },
  {
    id: 'motion', title: 'Motion light (PIR + relay)', blurb: 'PIR on D2 switches a relay on D7; the relay powers a lamp for 3 s. Click the PIR dome.',
    make: (s, h) => build('Motion light (PIR + relay)', [
      UNO, ['pir1', 'pir', 120, 80], ['v1', 'vcc', 130, 170, 180], ['g1', 'gnd', 170, 170],
      ['k1', 'relay', 210, 80], ['v2', 'vcc', 210, 150, 180], ['g2', 'gnd', 230, 150], ['v3', 'vcc', 250, 40],
      ['r1', 'resistor', 170, 40], ['led1', 'led', 110, 20, 90, { color: 'yellow' }], ['g3', 'gnd', 80, 70],
    ], [
      ['pir1.OUT', 'uno.D2'], ['pir1.VCC', 'v1.v'], ['pir1.GND', 'g1.g'],
      ['k1.IN', 'uno.D7'], ['k1.VCC', 'v2.v'], ['k1.GND', 'g2.g'], ['k1.COM', 'v3.v'],
      ['k1.NO', 'r1.b'], ['r1.a', 'led1.a'], ['led1.k', 'g3.g'],
    ], s, h),
  },
  {
    id: 'motor', title: 'DC motor + transistor', blurb: 'PWM on D9 → 1 kΩ → NPN switches a motor from 5 V. Speed ramps up and down.',
    make: (s, h) => build('DC motor + transistor', [
      UNO, ['r1', 'resistor', 310, 140, 0, { ohms: 1000 }], ['q1', 'npn', 390, 130], ['m1', 'dcmotor', 370, 20], ['v1', 'vcc', 370, 90, 180],
    ], [['uno.D9', 'r1.a'], ['r1.b', 'q1.b'], ['q1.e', 'uno.GND3'], ['q1.c', 'm1.n'], ['m1.p', 'v1.v']], s, h),
  },
  {
    id: 'breadboard', title: 'Breadboard: LED circuit', blurb: 'Parts plugged into the holes are wired through the column strips; two jumpers bring 5 V and GND to the rails. Drag a part and its pins snap into the holes.',
    make: (s, h) => build('Breadboard: LED circuit', [
      ['bb1', 'breadboard', 60, 120], ['v1', 'vcc', 90, 60], ['g1', 'gnd', 20, 150],
      ['r1', 'resistor', 140, 210, 0, { ohms: 330 }], ['led1', 'led', 220, 210, 270, { color: 'green' }],
    ], [['v1.v', 'bb1.tp1'], ['g1.g', 'bb1.tn1'], ['bb1.c3', 'bb1.tp3'], ['bb1.c9', 'bb1.tn3']],
    s || '// This circuit has no microcontroller – it is a breadboard exercise.\n// Add an Arduino Uno or Nano to the canvas to write code for it.\n', h),
  },
  {
    id: 'logiclab', title: 'Logic lab (no MCU)', blurb: 'Logic States → AND gate → LED, and a clock divided by a D flip-flop on the oscilloscope. Click the 0/1 boxes.',
    make: (s, h) => build('Logic lab', [
      ['ls1', 'logicstate', 60, 60], ['ls2', 'logicstate', 60, 120], ['and1', 'and', 160, 90], ['r1', 'resistor', 240, 100], ['led1', 'led', 310, 120, 0, { color: 'green' }], ['g1', 'gnd', 310, 200],
      ['ck1', 'clockgen', 60, 260, 0, { freq: '10' }], ['ff1', 'dff', 160, 240], ['osc1', 'scope', 300, 240, 0, { timebase: '50' }], ['g2', 'gnd', 410, 400],
    ], [
      ['ls1.out', 'and1.a'], ['ls2.out', 'and1.b'], ['and1.y', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'g1.g'],
      ['ck1.out', 'ff1.CLK'], ['ff1.nQ', 'ff1.D', [{ x: 250, y: 330 }, { x: 140, y: 330 }]],
      ['ck1.out', 'osc1.A', [{ x: 130, y: 230 }, { x: 290, y: 230 }]], ['ff1.Q', 'osc1.B'], ['osc1.GND', 'g2.g'],
    ], s || '// This circuit has no microcontroller – it is pure logic.\n// Add an Arduino Uno or Nano to the canvas to write code for it.\n', h),
  },
  {
    id: 'rcfilter', title: 'RC filter on the scope (no MCU)', blurb: 'A 100 Hz square wave from the function generator through 1 kΩ / 1 µF. Channel A is the input, B the capacitor charging and discharging (τ = 1 ms). Change R, C or the frequency and watch.',
    make: (s, h) => build('RC filter on the scope', [
      ['fg1', 'funcgen', 40, 80, 0, { wave: 'square', freq: 100, amp: 2.5, offset: 2.5 }], ['r1', 'resistor', 180, 90, 0, { ohms: 1000 }],
      ['c1', 'capacitor', 280, 140, 90, { farads: 1e-6 }], ['g1', 'gnd', 290, 220], ['osc1', 'scope', 420, 40, 0, { timebase: '2', vdivA: '1', vdivB: '1', posA: 0.5, posB: -3.5 }], ['g2', 'gnd', 400, 270],
    ], [
      ['fg1.out', 'r1.a'], ['r1.b', 'c1.a'], ['c1.b', 'g1.g'], ['fg1.com', 'g1.g', 220],
      ['fg1.out', 'osc1.A', 60], ['r1.b', 'osc1.B'], ['osc1.GND', 'g2.g'],
    ], s || '// This circuit has no microcontroller – it is an analog exercise.\n// Add an Arduino Uno or Nano to the canvas to write code for it.\n', h),
  },
  {
    id: 'ne555', title: '555 LED blinker (no MCU)', blurb: 'A classic NE555 astable: R1 1 kΩ, R2 47 kΩ, C 10 µF ≈ 1.5 Hz. The scope shows the output and the capacitor swinging between ⅓ and ⅔ of 5 V.',
    make: (s, h) => build('555 LED blinker', [
      ['vcc1', 'vcc', 50, 20], ['u1', 'ne555', 160, 160], ['r1', 'resistor', 90, 80, 90, { ohms: 1000 }], ['r2', 'resistor', 40, 160, 90, { ohms: 47000 }],
      ['c1', 'elcap', 60, 290, 90, { farads: 1e-5 }], ['g1', 'gnd', 140, 340], ['r3', 'resistor', 260, 260, 0, { ohms: 330 }], ['led1', 'led', 340, 260, 0, { color: 'red' }],
      ['osc1', 'scope', 460, 40, 0, { timebase: '200', vdivA: '2', vdivB: '1', posA: 0.5, posB: -3.5 }], ['g2', 'gnd', 440, 270],
    ], [
      ['vcc1.v', 'u1.VCC'], ['vcc1.v', 'u1.RESET', 30], ['vcc1.v', 'r1.a'], ['r1.b', 'u1.DIS'], ['u1.DIS', 'r2.a'], ['r2.b', 'u1.THR'], ['u1.THR', 'u1.TRIG', 245],
      ['u1.TRIG', 'c1.p'], ['c1.n', 'g1.g'], ['u1.GND', 'g1.g'], ['u1.OUT', 'r3.a'], ['r3.b', 'led1.a'], ['led1.k', 'g1.g', 335],
      ['u1.OUT', 'osc1.A'], ['u1.THR', 'osc1.B'], ['osc1.GND', 'g2.g'],
    ], s || '// This circuit has no microcontroller – it is a 555 timer exercise.\n// Add an Arduino Uno or Nano to the canvas to write code for it.\n', h),
  },
  {
    id: 'oled', title: 'OLED display (I²C)', blurb: 'SSD1306 128×64 with Adafruit_SSD1306: text, shapes and a bouncing ball.',
    make: (s, h) => build('OLED display (I²C)', [UNO, ['oled1', 'oled', 150, 460]], i2cWires('oled1'), s, h),
  },
  {
    id: 'lcdi2c', title: 'LCD 16×2 I²C', blurb: 'LiquidCrystal_I2C – a 16×2 LCD with just four wires.',
    make: (s, h) => build('LCD 16×2 I²C', [UNO, ['lcd1', 'lcd1602i2c', 100, 460]], i2cWires('lcd1'), s, h),
  },
  {
    id: 'bmp280', title: 'BMP280 barometer (I²C)', blurb: 'Temperature, pressure and altitude from a BMP280. Change the values live.',
    make: (s, h) => build('BMP280 barometer (I²C)', [UNO, ['bmp1', 'bmp280', 150, 460]], i2cWires('bmp1'), s, h),
  },
  {
    id: 'mpu6050', title: 'MPU-6050 tilt (I²C)', blurb: 'Accelerometer pitch/roll and gyro from an MPU-6050. Tilt it with the sliders.',
    make: (s, h) => build('MPU-6050 tilt (I²C)', [UNO, ['imu1', 'mpu6050', 150, 460]], i2cWires('imu1'), s, h),
  },
  {
    id: 'i2cscan', title: 'I²C scanner', blurb: 'Three devices on one bus; the classic scanner sketch finds their addresses.',
    make: (s, h) => build('I²C scanner', [UNO, ['oled1', 'oled', 40, 460], ['bmp1', 'bmp280', 200, 460], ['imu1', 'mpu6050', 300, 460]],
      [...i2cWires('oled1'), ...i2cWires('bmp1'), ...i2cWires('imu1')], s, h),
  },
  {
    id: 'esp32blink', title: 'ESP32 blink & fade', blurb: 'On-board LED on GPIO2 plus an LEDC PWM fade on GPIO5.',
    make: (s, h) => build('ESP32 blink & fade', [ESP, ['r1', 'resistor', 220, 350, 90], ['led1', 'led', 240, 400, 0, { color: 'blue' }], ['g1', 'gnd', 240, 470]],
      [['esp.D5', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'g1.g']], s, h),
  },
  {
    id: 'esp32mqtt', title: 'ESP32 IoT: Wi-Fi + MQTT', blurb: 'DHT22 readings published over MQTT; switch the LED from the IoT tab (topic home/room/led).',
    make: (s, h) => build('ESP32 IoT: Wi-Fi + MQTT', [ESP, ['dht1', 'dht22', 320, 380, 180], ['r1', 'resistor', 220, 350, 90], ['led1', 'led', 240, 400, 0, { color: 'yellow' }], ['g1', 'gnd', 240, 470]], [
      ['dht1.DATA', 'esp.D15'], ['dht1.VCC', 'esp.3V3'], ['dht1.GND', 'esp.GND2', 360],
      ['esp.D5', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'g1.g'],
    ], s, h),
  },
  {
    id: 'esp32oled', title: 'ESP32 + OLED + ADC', blurb: 'Potentiometer on GPIO34 (12-bit ADC) shown on an SSD1306 over I²C (GPIO21/22).',
    make: (s, h) => build('ESP32 + OLED + ADC', [ESP, ['oled1', 'oled', 140, 400], ['pot1', 'pot', 140, 100, 0, { position: 50 }], ['g1', 'gnd', 140, 150], ['v1', 'vcc33', 180, 150, 180]], [
      ['oled1.SDA', 'esp.D21', 350], ['oled1.SCL', 'esp.D22', 360], ['oled1.VCC', 'esp.3V3', 370], ['oled1.GND', 'esp.GND2', 380],
      ['pot1.sig', 'esp.D34'], ['pot1.gnd', 'g1.g'], ['pot1.vcc', 'v1.v'],
    ], s, h),
  },
];
