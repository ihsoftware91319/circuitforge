import { snippetCompletion as snip, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';

const fn = (label: string, template: string, detail: string, info: string): Completion => snip(template, { label, detail, info, type: 'function' });
const k = (label: string, detail: string, type = 'constant'): Completion => ({ label, detail, type });

/** Top-level Arduino API (core + bundled libraries). */
export const ARDUINO_GLOBALS: Completion[] = [
  fn('setup', 'void setup() {\n\t${}\n}', 'void setup()', 'Runs once at power-up / reset.'),
  fn('loop', 'void loop() {\n\t${}\n}', 'void loop()', 'Runs over and over after setup().'),
  fn('pinMode', 'pinMode(${pin}, ${OUTPUT});', '(pin, mode)', 'Configure a pin as INPUT, OUTPUT or INPUT_PULLUP.'),
  fn('digitalWrite', 'digitalWrite(${pin}, ${HIGH});', '(pin, value)', 'Drive a pin HIGH or LOW.'),
  fn('digitalRead', 'digitalRead(${pin})', '(pin) → int', 'Read a pin: HIGH or LOW.'),
  fn('analogRead', 'analogRead(${A0})', '(pin) → 0..1023', '10-bit ADC reading, 0–5 V.'),
  fn('analogWrite', 'analogWrite(${pin}, ${value});', '(pin, 0..255)', 'PWM output on pins 3, 5, 6, 9, 10, 11.'),
  fn('delay', 'delay(${ms});', '(ms)', 'Pause for milliseconds.'),
  fn('delayMicroseconds', 'delayMicroseconds(${us});', '(us)', 'Pause for microseconds.'),
  fn('millis', 'millis()', '() → unsigned long', 'Milliseconds since start.'),
  fn('micros', 'micros()', '() → unsigned long', 'Microseconds since start (4 µs resolution).'),
  fn('pulseIn', 'pulseIn(${pin}, ${HIGH}, ${timeout})', '(pin, level, timeout) → µs', 'Measure the length of a pulse.'),
  fn('shiftOut', 'shiftOut(${dataPin}, ${clockPin}, ${MSBFIRST}, ${value});', '(data, clock, order, byte)', 'Clock a byte out bit by bit (e.g. 74HC595).'),
  fn('shiftIn', 'shiftIn(${dataPin}, ${clockPin}, ${MSBFIRST})', '(data, clock, order) → byte', 'Clock a byte in.'),
  fn('tone', 'tone(${pin}, ${frequency});', '(pin, Hz[, ms])', 'Square wave on a pin – plays on the buzzer.'),
  fn('noTone', 'noTone(${pin});', '(pin)', 'Stop tone().'),
  fn('attachInterrupt', 'attachInterrupt(digitalPinToInterrupt(${2}), ${isr}, ${CHANGE});', '(irq, fn, mode)', 'Call a function on a pin change (pins 2, 3).'),
  fn('detachInterrupt', 'detachInterrupt(digitalPinToInterrupt(${2}));', '(irq)', ''),
  fn('map', 'map(${value}, ${fromLow}, ${fromHigh}, ${toLow}, ${toHigh})', '(x, a, b, c, d) → long', 'Re-map a number from one range to another.'),
  fn('constrain', 'constrain(${x}, ${low}, ${high})', '(x, lo, hi)', 'Clamp a value.'),
  fn('random', 'random(${max})', '([min,] max) → long', 'Pseudo-random number.'),
  fn('randomSeed', 'randomSeed(analogRead(${A5}));', '(seed)', ''),
  fn('abs', 'abs(${x})', '(x)', ''), fn('min', 'min(${a}, ${b})', '(a, b)', ''), fn('max', 'max(${a}, ${b})', '(a, b)', ''),
  fn('bitRead', 'bitRead(${value}, ${bit})', '(x, n)', ''), fn('bitWrite', 'bitWrite(${value}, ${bit}, ${1});', '(x, n, b)', ''),
  fn('for', 'for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}', 'loop', ''),
  fn('if', 'if (${condition}) {\n\t${}\n}', 'block', ''),
  ...['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'MSBFIRST', 'LSBFIRST', 'CHANGE', 'RISING', 'FALLING', 'true', 'false'].map(c => k(c, 'constant')),
  ...['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map(c => k(c, 'analog pin')),
  ...['byte', 'boolean', 'bool', 'word', 'String', 'unsigned long', 'uint8_t', 'uint16_t', 'int16_t', 'uint32_t'].map(c => k(c, 'type', 'type')),
  k('Serial', 'HardwareSerial – USB/UART', 'variable'),
  k('WiFi', 'ESP32 Wi-Fi (simulated)', 'variable'),
  ...['WL_CONNECTED', 'INPUT_PULLDOWN'].map(c => k(c, 'constant')),
  fn('ledcAttach', 'ledcAttach(${pin}, ${5000}, ${8});', 'ESP32: (pin, Hz, bits)', 'Attach a PWM channel to a pin (Arduino-ESP32 3.x).'),
  fn('ledcWrite', 'ledcWrite(${pin}, ${duty});', 'ESP32: (pin, duty)', 'Set PWM duty.'),
  snip('#include <WiFi.h>\n#include <PubSubClient.h>\nWiFiClient net;\nPubSubClient mqtt(net);', { label: 'PubSubClient', detail: 'ESP32 library', info: 'MQTT: setServer, connect, publish, subscribe, setCallback, loop', type: 'class' }),
  snip('#include <ESP32Servo.h>\nServo ${servo};', { label: 'ESP32Servo', detail: 'ESP32 library', info: 'attach(pin), write(angle)', type: 'class' }),
  snip('#include <LiquidCrystal.h>\nLiquidCrystal lcd(${12}, ${11}, ${5}, ${4}, ${3}, ${2});', { label: 'LiquidCrystal', detail: 'library', info: 'HD44780 16×2 LCD (RS, E, D4–D7)', type: 'class' }),
  snip('#include <Servo.h>\nServo ${servo};', { label: 'Servo', detail: 'library', info: 'attach(pin), write(angle 0–180)', type: 'class' }),
  snip('#include <DHT.h>\nDHT dht(${2}, DHT22);', { label: 'DHT', detail: 'library', info: 'DHT11/22: begin(), readTemperature(), readHumidity()', type: 'class' }),
  snip('#include <Stepper.h>\nStepper ${motor}(2048, 8, 10, 9, 11);', { label: 'Stepper', detail: 'library', info: 'setSpeed(rpm), step(n)', type: 'class' }),
  snip('#include <Keypad.h>\n', { label: 'Keypad', detail: 'library', info: 'Keypad(makeKeymap(keys), rowPins, colPins, rows, cols); getKey()', type: 'class' }),
  snip('#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 display(128, 64, &Wire, -1);', { label: 'Adafruit_SSD1306', detail: 'library', info: 'OLED 128×64: begin(SSD1306_SWITCHCAPVCC, 0x3C), print, draw…, display()', type: 'class' }),
  snip('#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(${0x27}, 16, 2);', { label: 'LiquidCrystal_I2C', detail: 'library', info: 'I²C LCD: init(), backlight(), setCursor, print', type: 'class' }),
  snip('#include <Adafruit_BMP280.h>\nAdafruit_BMP280 bmp;', { label: 'Adafruit_BMP280', detail: 'library', info: 'begin(0x76), readTemperature(), readPressure() Pa, readAltitude(1013.25)', type: 'class' }),
  snip('#include <MPU6050.h>\nMPU6050 mpu;', { label: 'MPU6050', detail: 'library', info: 'initialize(), testConnection(), getMotion6(&ax,&ay,&az,&gx,&gy,&gz)', type: 'class' }),
  ...['SSD1306_WHITE', 'SSD1306_BLACK', 'SSD1306_INVERSE', 'SSD1306_SWITCHCAPVCC'].map(c => k(c, 'constant')),
  ...['Wire', 'SPI', 'EEPROM', 'SoftwareSerial'].map(l => snip(`#include <${l}.h>\n`, { label: l, detail: 'library', type: 'class' })),
];

/** Members offered after "Serial." / "lcd." etc. */
const MEMBERS: Record<string, Completion[]> = {
  Serial: [
    fn('begin', 'begin(${9600});', '(baud)', 'Open the serial port (9600 matches the monitor).'),
    fn('print', 'print(${value});', '(value[, format])', 'Print text or a number.'),
    fn('println', 'println(${value});', '(value[, format])', 'Print followed by a newline.'),
    fn('available', 'available()', '() → int', 'Bytes waiting to be read (type in the monitor\'s input box).'),
    fn('read', 'read()', '() → int', 'Read one byte (-1 if none).'),
    fn('readStringUntil', "readStringUntil('\\n')", '(char) → String', ''),
    fn('parseInt', 'parseInt()', '() → long', ''),
    fn('write', 'write(${byte});', '(byte)', ''),
    fn('flush', 'flush();', '()', ''),
  ],
  LiquidCrystal: ['begin(16, 2);', 'print(${text});', 'setCursor(${col}, ${row});', 'clear();', 'home();', 'cursor();', 'noCursor();', 'blink();', 'noBlink();', 'display();', 'noDisplay();', 'scrollDisplayLeft();', 'scrollDisplayRight();', 'createChar(${0}, ${bitmap});']
    .map(t => fn(t.split('(')[0], t, 'LiquidCrystal', '')),
  Servo: ['attach(${9});', 'write(${90});', 'writeMicroseconds(${1500});', 'read()', 'detach();', 'attached()'].map(t => fn(t.split('(')[0], t, 'Servo', '')),
  DHT: ['begin();', 'readTemperature()', 'readHumidity()', 'readTemperature(true)', 'computeHeatIndex(${t}, ${h}, false)'].map(t => fn(t.split('(')[0] + (t.includes('true') ? ' (°F)' : ''), t, 'DHT', '')),
  Stepper: ['setSpeed(${10});', 'step(${steps});'].map(t => fn(t.split('(')[0], t, 'Stepper', '')),
  Adafruit_SSD1306: ['begin(SSD1306_SWITCHCAPVCC, ${0x3C})', 'clearDisplay();', 'display();', 'setTextSize(${1});', 'setTextColor(SSD1306_WHITE);', 'setCursor(${0}, ${0});', 'print(${text});', 'println(${text});',
    'drawPixel(${x}, ${y}, SSD1306_WHITE);', 'drawLine(${x0}, ${y0}, ${x1}, ${y1}, SSD1306_WHITE);', 'drawRect(${x}, ${y}, ${w}, ${h}, SSD1306_WHITE);', 'fillRect(${x}, ${y}, ${w}, ${h}, SSD1306_WHITE);',
    'drawCircle(${x}, ${y}, ${r}, SSD1306_WHITE);', 'fillCircle(${x}, ${y}, ${r}, SSD1306_WHITE);', 'drawRoundRect(${x}, ${y}, ${w}, ${h}, ${r}, SSD1306_WHITE);', 'drawTriangle(${x0}, ${y0}, ${x1}, ${y1}, ${x2}, ${y2}, SSD1306_WHITE);',
    'drawBitmap(${x}, ${y}, ${bitmap}, ${w}, ${h}, SSD1306_WHITE);', 'invertDisplay(${true});', 'setRotation(${0});', 'width()', 'height()'].map(t => fn(t.split('(')[0], t, 'Adafruit_SSD1306', '')),
  LiquidCrystal_I2C: ['init();', 'backlight();', 'noBacklight();', 'setCursor(${col}, ${row});', 'print(${text});', 'clear();', 'home();', 'createChar(${0}, ${bitmap});', 'cursor();', 'blink();']
    .map(t => fn(t.split('(')[0], t, 'LiquidCrystal_I2C', '')),
  Adafruit_BMP280: ['begin(${0x76})', 'readTemperature()', 'readPressure()', 'readAltitude(${1013.25})'].map(t => fn(t.split('(')[0], t, 'Adafruit_BMP280', '')),
  MPU6050: ['initialize();', 'testConnection()', 'getMotion6(&${ax}, &${ay}, &${az}, &${gx}, &${gy}, &${gz});', 'getAcceleration(&${x}, &${y}, &${z});', 'getRotation(&${x}, &${y}, &${z});', 'getTemperature()', 'setFullScaleAccelRange(MPU6050_ACCEL_FS_${2});']
    .map(t => fn(t.split('(')[0], t, 'MPU6050', '')),
  Wire: ['begin();', 'beginTransmission(${0x3C});', 'write(${byte});', 'endTransmission()', 'requestFrom(${0x68}, ${6});', 'available()', 'read()', 'setClock(${400000});'].map(t => fn(t.split('(')[0], t, 'TwoWire', '')),
  WiFi: ['begin(${"ssid"}, ${"password"});', 'status()', 'localIP()', 'disconnect();', 'macAddress()', 'RSSI()'].map(t => fn(t.split('(')[0], t, 'WiFi', '')),
  PubSubClient: ['setServer(${"broker.local"}, ${1883});', 'setCallback(${callback});', 'connect(${"client-id"})', 'connected()', 'publish(${"topic"}, ${"payload"});', 'subscribe(${"topic"});', 'loop();'].map(t => fn(t.split('(')[0], t, 'PubSubClient', '')),
  Keypad: ['getKey()', 'waitForKey()', 'getState()', 'setDebounceTime(${10});', 'setHoldTime(${500});'].map(t => fn(t.split('(')[0], t, 'Keypad', '')),
};

/** Figure out which class a variable belongs to from declarations like "LiquidCrystal lcd(...)". */
function typeOfVar(doc: string, name: string): string | null {
  if (name === 'Serial') return 'Serial';
  if (name === 'Wire') return 'Wire';
  if (name === 'WiFi') return 'WiFi';
  const m = new RegExp(`\\b(LiquidCrystal_I2C|LiquidCrystal|Servo|DHT|Stepper|Keypad|Adafruit_SSD1306|Adafruit_BMP280|MPU6050|PubSubClient)\\s+${name}\\b`).exec(doc);
  return m ? m[1] : null;
}

export function arduinoCompletions(ctx: CompletionContext): CompletionResult | null {
  const member = ctx.matchBefore(/\b([A-Za-z_]\w*)\.\w*$/);
  if (member) {
    const [obj] = member.text.split('.');
    const t = typeOfVar(ctx.state.doc.toString(), obj);
    if (t && MEMBERS[t]) return { from: member.from + obj.length + 1, options: MEMBERS[t], validFor: /^\w*$/ };
    return null;
  }
  const word = ctx.matchBefore(/[A-Za-z_#]\w*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  const line = ctx.state.doc.lineAt(ctx.pos).text;
  if (/^\s*\/\//.test(line)) return null;
  return { from: word.from, options: ARDUINO_GLOBALS, validFor: /^\w*$/ };
}

export const NEW_SKETCH = `// New sketch – runs on the board in your design.

void setup() {
  Serial.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

export const NEW_ESP32_SKETCH = `// New ESP32 sketch. Wi-Fi and MQTT go to CircuitForge's built-in broker (see the IoT / MQTT tab).
#include <WiFi.h>
#include <PubSubClient.h>

WiFiClient net;
PubSubClient mqtt(net);

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  WiFi.begin("CircuitForge-WiFi", "simulated");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
  mqtt.setServer("broker.local", 1883);
  mqtt.connect("my-esp32");
}

void loop() {
  digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  mqtt.publish("demo/uptime", String(millis() / 1000));
  mqtt.loop();
  delay(1000);
}
`;
