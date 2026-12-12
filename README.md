# ProtoSim IoT

A browser-based circuit + firmware simulator — a Proteus alternative focused on a fast, searchable,
manageable UI. Draw a schematic, compile C firmware, and run it on an emulated ATmega328P (Arduino Uno) before touching hardware.

## Run it

```bash
npm install
npm run dev          # http://localhost:5173
```

Compiling code from the **Code** tab needs `avr-gcc` + `avr-libc` on the machine running the dev server
(`sudo apt install gcc-avr avr-libc`, macOS: `brew tap osx-cross/avr && brew install avr-gcc`). The Arduino core and
libraries are bundled in `arduino/`, so nothing else is required. The bundled examples are pre-compiled, so the
simulator works without the toolchain (and in the static hosted build, which cannot compile).

```bash
npm run typecheck    # tsc
npm test             # build-pipeline tests + headless simulator tests (real firmware)
npm run examples     # recompile firmware/*.ino -> src/examples/*.hex
```

## What's in it

**91 parts in 13 categories** – 83 with simulation models, 8 drawing-only (marked *visual* in the library).

| Category | Parts (simulated unless marked) |
|---|---|
| Prototyping | **Breadboard** (30 columns): holes a–e / f–j of a column are joined, four power rails, centre gap for chips. Parts plugged into the holes are wired automatically; click a hole to run a jumper. |
| Boards | Arduino Uno, Nano (incl. analog-only A6/A7), Pro Mini 5V, **ESP32 DevKit** (see below) · Raspberry Pi Pico *visual* |
| Passive | Resistor, potentiometer, slide pot, diode, Schottky diode · capacitor, electrolytic capacitor, inductor, crystal, Zener diode, fuse, NTC thermistor *visual* |
| Semiconductors | NPN (TO-92), PNP (TO-92), N-MOSFET, P-MOSFET (TO-220) (switch models, breadboard-ready in-line legs), PC817 optocoupler |
| Output | LED (PWM brightness, burn detection), RGB LED (CC/CA), lamp (5/9/12 V), buzzer (plays audio, measures frequency) |
| Displays | OLED 128×64 SSD1306 (I²C), LCD 16×2 HD44780 (parallel 4/8-bit and I²C backpack), 7-segment (CC/CA), 4-digit multiplexed 7-seg, 10-LED bar graph, 8×8 matrix |
| Input | Push button, slide switch, SPDT toggle, DIP ×4, keypad 4×4, joystick, rotary encoder KY-040, tilt/reed switch |
| Sensors | DHT22 (real 1-wire protocol), HC-SR04 (real trig/echo timing), BMP280, MPU-6050, DS3231 RTC and ADS1115 16-bit ADC (I²C, real registers), PIR, IR obstacle, LDR module, LM35, soil moisture, MQ-2 gas, touch (TTP223), sound, flame, hall, rain |
| Actuators | Servo (pulse width → angle), DC motor (speed/direction), stepper 28BYJ-48 + ULN2003, relay module, L298N dual H-bridge |
| Logic ICs | AND, OR, NOT, NAND, NOR, XOR, XNOR, BUF, D and JK flip-flops, CD4017 decade counter, 74HC138 decoder, CD4511 BCD→7-segment, 74HC595 shift register |
| Logic tools | Logic State (click to toggle 0/1), Logic Toggle (momentary), Clock generator (0.5 Hz – 10 kHz, duty) |
| Power | GND, 5 V, 3.3 V, battery (1.5–12 V), adjustable DC source (0–30 V), 7805 (5 V) and AMS1117 (3.3 V) regulators |
| Instruments | 4-channel oscilloscope (per-channel on/off, DC/AC coupling, volts/div; time/div; edge trigger; Vpp and frequency readouts), voltmeter (DC or true-RMS AC), logic probe (TTL/CMOS thresholds) |

Sensor values (temperature, distance, light, gas…) are sliders in the Properties panel and can be changed while the simulation runs. Interactive parts respond to clicks during simulation (buttons, keys, switches, PIR, encoder, joystick).

**24 examples** (19 Arduino sketches, 3 ESP32 sketches and 2 no-MCU designs): Blink, Breadboard LED circuit, Button, Pot dimmer, Traffic light, LCD hello, DHT22 weather, Ultrasonic distance, Servo sweep, 74HC595 Knight Rider, Keypad, 7-segment counter, Stepper, Motion light (PIR + relay), DC motor + transistor, OLED graphics, I²C LCD, BMP280 barometer, MPU-6050 tilt, I²C scanner, ESP32 blink & fade, ESP32 Wi-Fi + MQTT, ESP32 + OLED + ADC and the Logic lab.

**Breadboard:** hole pitch is 20 units, the same as the DIP chips and modules, so chips straddle the centre gap and every library part lines up. Dropping or dragging a part near the board snaps its pins into the holes, a board carries the parts plugged into it, and the checker warns when a part has two pins in the same strip (shorted out). Parts with schematic-style or off-pitch pins (gates, scope, L298N) are not meant to be plugged in; use wires for those.

**Editor:** fuzzy search by function, favorites, recents, Ctrl+K palette, undo/redo, auto-routed wires with manual bends (click empty space while wiring), net highlight, outline, inspector with live pin voltages, light/dark theme.

**Instruments & checks:** logic analyzer, serial monitor, wires coloured by voltage, ERC (shorts, 3.3 V/5 V tied, LED without resistor, motor on a GPIO pin, floating pins).

## Deploying (Vercel)

Import this repository at https://vercel.com/new; `vercel.json` sets everything up and every push to `main` redeploys.
The deployment serves the app **and compiles sketches online**: `api/compile.ts` is a Vercel Function that runs
the same build pipeline as the dev server, using the self-contained AVR toolchain in `toolchain/`.

* `toolchain/` is built by `npm run toolchain` (from Ubuntu's gcc-avr / binutils-avr / avr-libc). Every program in it
  starts through a bundled glibc loader, so it runs on hosts with an older glibc (Vercel uses Amazon Linux 2023);
  this was verified inside an Ubuntu 20.04 (glibc 2.31) root, producing byte-identical firmware. Licences and source
  pointers: `toolchain/SOURCES.md`.
* The deploy pre-compiles the Arduino core and all bundled libraries (`npm run precompile-libs`), so a compile on a
  fresh server only builds the sketch itself.
* The endpoint is public, so it rejects code that tries to read server files (`#include` of absolute or `..` paths,
  computed includes, `.incbin` / `.include`), runs the compiler with an empty environment, limits sketch size
  (100 KB) and rate-limits each address (30 compiles per minute per server instance).

## Coding

Write normal **Arduino sketches** in the Code tab: `setup()` / `loop()`, `pinMode`, `digitalWrite`, `analogRead`,
`analogWrite`, `millis`, `pulseIn`, `shiftOut`, `tone`, `attachInterrupt`, `Serial`… on the official Arduino AVR core.

* **Compile & Run** (`Ctrl+S`) builds for the board in your design (Uno / Nano / Pro Mini) and restarts the simulation with it.
* Errors and warnings appear inline and in a clickable list, on your own line numbers (prototypes are generated like the Arduino IDE).
* C++ highlighting, Arduino autocomplete (`Ctrl+Space`, also `Serial.` / `lcd.` members), bracket matching, search.
* Shows flash and RAM use. Plain AVR C (a file with its own `main()`) still works too.
* Libraries: `Adafruit_SSD1306` + `Adafruit_GFX`, `LiquidCrystal_I2C`, `Adafruit_BMP280`, `MPU6050`, `LiquidCrystal`, `Servo`, `Stepper`, `DHT`, `Keypad`
  (API-compatible implementations written for ProtoSim IoT) plus `Wire`, `SPI`, `EEPROM`, `SoftwareSerial` from the Arduino core.
  Other libraries (NeoPixel, etc.) are not available yet.
* ESP32 / Pico code cannot run yet; the editor says so when the design only has one of those boards.

## ESP32

ESP32 sketches use the Arduino-ESP32 API and compile to **WebAssembly**, which runs in the browser against a
ProtoSim IoT implementation of that API (`esp32/`). It is a *behavioural* model, not an Xtensa CPU emulator:

* Works: `pinMode` / `digitalWrite` / `digitalRead` at 3.3 V (incl. `INPUT_PULLDOWN`), 12-bit `analogRead` on any pin,
  LEDC PWM (2.x channel API and 3.x `ledcAttach`), `analogWrite`, `tone`, `attachInterrupt`, `millis` / `micros` /
  `delay`, `pulseIn`, `Serial` (incl. `printf`), `String`, `Wire` on GPIO21/22 (all I²C parts work), `ESP32Servo`,
  and the bundled libraries (DHT, SSD1306, LiquidCrystal_I2C, BMP280, MPU6050, Keypad, Stepper…).
* **Wi-Fi and MQTT are simulated**: `WiFi.begin()` connects after ~1 s of simulated time (toggle the board's *Wi-Fi
  network* property to test reconnect logic); `PubSubClient` talks to a built-in broker that the **IoT / MQTT** tab
  watches and publishes to.
* Not modelled: real radio/TCP (no HTTP to the internet yet), Bluetooth, FreeRTOS tasks, ESP-IDF / register-level code,
  deep sleep, cycle-accurate timing (time advances in `delay()` and a little on every hardware call).
* Compiling ESP32 sketches needs clang with the wasm32-wasi target, wasm-ld and binaryen
  (`sudo apt install clang lld wasi-libc libclang-rt-18-dev-wasm32 binaryen`) on the machine running the app.
  The Vercel deployment does not include that toolchain yet, so online it runs the ESP32 examples but cannot
  compile new ESP32 code; AVR boards compile online as before.

## Honest limitations

* **Digital-level solver, not SPICE.** Resistors pass logic levels; voltage dividers, RC timing, capacitors and analog transistor behaviour are not modelled. Planned: ngspice (WASM).
* AVR boards are emulated instruction by instruction; the ESP32 is a behavioural API model (see above); the Pico is drawing-only.
* **I²C is modelled at the transaction level** (no bit timing, no pull-up requirement); SPI devices are not modelled yet.
* Buzzer audio is a single voice; WS2812/NeoPixel and IR remote timing are not modelled yet.

## Layout

```
src/model.ts        types, geometry, wire router
src/parts.tsx       part library (add a part = add one entry)
src/breadboard.ts   breadboard strips, plug-in detection, snap-to-hole
src/netlist.ts      nets + electrical rule check
src/sim/engine.ts   avr8js + net solver + one behaviour model per part
src/sim/runtime.ts  run loop + live state
src/components/     Canvas, PartsPanel, RightPanel, BottomPanel, CommandPalette
firmware/*.ino      example sketches (compiled to src/examples/*.hex)
server/arduino.ts   Arduino build pipeline (prototypes, library resolution, cached core)
arduino/            vendored Arduino AVR core + bundled libraries
```

## Roadmap (suggested order)

1. More I²C/SPI parts: BME280, MAX7219, SPI TFT, SD card
2. Raspberry Pi Pico (rp2040js), then ESP32 (QEMU/Renode backend) with a Wi-Fi/MQTT mock
3. WS2812 NeoPixels, IR receiver + remote, L298N motor driver
4. ngspice-WASM for analog parts (RC filters, op-amps, real transistor curves)
5. Import KiCad symbol libraries (thousands of drawing-only parts), export netlist/BOM
