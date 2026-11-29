# CircuitForge

A browser-based circuit + firmware simulator (working name) — a Proteus alternative focused on a fast, searchable,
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

**78 parts in 13 categories** – 73 with simulation models, 5 drawing-only (marked *visual* in the library).

| Category | Parts (simulated unless marked) |
|---|---|
| Boards | Arduino Uno, Nano (incl. analog-only A6/A7), Pro Mini 5V · ESP32 DevKit *visual* · Raspberry Pi Pico *visual* |
| Passive | Resistor, potentiometer, slide pot, diode · capacitor, inductor, crystal *visual* |
| Semiconductors | NPN, PNP, N-MOSFET (switch models) |
| Output | LED (PWM brightness, burn detection), RGB LED (CC/CA), buzzer (plays audio, measures frequency) |
| Displays | OLED 128×64 SSD1306 (I²C), LCD 16×2 HD44780 (parallel 4/8-bit and I²C backpack), 7-segment (CC/CA), 4-digit multiplexed 7-seg, 10-LED bar graph, 8×8 matrix |
| Input | Push button, slide switch, SPDT toggle, DIP ×4, keypad 4×4, joystick, rotary encoder KY-040, tilt/reed switch |
| Sensors | DHT22 (real 1-wire protocol), HC-SR04 (real trig/echo timing), BMP280 and MPU-6050 (I²C, real registers), PIR, IR obstacle, LDR module, LM35, soil moisture, MQ-2 gas, touch (TTP223), sound, flame, hall, rain |
| Actuators | Servo (pulse width → angle), DC motor (speed/direction), stepper 28BYJ-48 + ULN2003, relay module, L298N dual H-bridge |
| Logic ICs | AND, OR, NOT, NAND, NOR, XOR, XNOR, BUF, D and JK flip-flops, CD4017 decade counter, 74HC138 decoder, CD4511 BCD→7-segment, 74HC595 shift register |
| Logic tools | Logic State (click to toggle 0/1), Logic Toggle (momentary), Clock generator (0.5 Hz – 10 kHz, duty) |
| Power | GND, 5 V, 3.3 V, battery (1.5–12 V), adjustable DC source (0–30 V) |
| Instruments | 4-channel oscilloscope (live screen, frequency readout), voltmeter (PWM-averaged), logic probe (H/L/Z) |

Sensor values (temperature, distance, light, gas…) are sliders in the Properties panel and can be changed while the simulation runs. Interactive parts respond to clicks during simulation (buttons, keys, switches, PIR, encoder, joystick).

**20 examples** (19 Arduino sketches + a no-MCU logic lab): Blink, Button, Pot dimmer, Traffic light, LCD hello, DHT22 weather, Ultrasonic distance, Servo sweep, 74HC595 Knight Rider, Keypad, 7-segment counter, Stepper, Motion light (PIR + relay), DC motor + transistor, OLED graphics, I²C LCD, BMP280 barometer, MPU-6050 tilt, I²C scanner.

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
  (API-compatible implementations written for CircuitForge) plus `Wire`, `SPI`, `EEPROM`, `SoftwareSerial` from the Arduino core.
  Other libraries (NeoPixel, etc.) are not available yet.
* ESP32 / Pico code cannot run yet; the editor says so when the design only has one of those boards.

## Honest limitations

* **Digital-level solver, not SPICE.** Resistors pass logic levels; voltage dividers, RC timing, capacitors and analog transistor behaviour are not modelled. Planned: ngspice (WASM).
* **One emulated MCU type** (ATmega328P). ESP32 / Pico are drawing-only; they need rp2040js and a QEMU/Renode backend.
* **I²C is modelled at the transaction level** (no bit timing, no pull-up requirement); SPI devices are not modelled yet.
* Buzzer audio is a single voice; WS2812/NeoPixel and IR remote timing are not modelled yet.

## Layout

```
src/model.ts        types, geometry, wire router
src/parts.tsx       part library (add a part = add one entry)
src/netlist.ts      nets + electrical rule check
src/sim/engine.ts   avr8js + net solver + one behaviour model per part
src/sim/runtime.ts  run loop + live state
src/components/     Canvas, PartsPanel, RightPanel, BottomPanel, CommandPalette
firmware/*.ino      example sketches (compiled to src/examples/*.hex)
server/arduino.ts   Arduino build pipeline (prototypes, library resolution, cached core)
arduino/            vendored Arduino AVR core + bundled libraries
```

## Roadmap (suggested order)

1. More I²C/SPI parts: DS1307/DS3231 RTC, BME280, ADS1115, MAX7219, SPI TFT, SD card
2. Raspberry Pi Pico (rp2040js), then ESP32 (QEMU/Renode backend) with a Wi-Fi/MQTT mock
3. WS2812 NeoPixels, IR receiver + remote, L298N motor driver
4. ngspice-WASM for analog parts (RC filters, op-amps, real transistor curves)
5. Import KiCad symbol libraries (thousands of drawing-only parts), export netlist/BOM
