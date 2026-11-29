# Bundled libraries

* `Wire`, `SPI`, `SoftwareSerial`, `EEPROM` – from the official Arduino AVR core 1.8.6 (LGPL-2.1, see ../CORE-COPYRIGHT).
* `LiquidCrystal`, `Servo`, `Stepper`, `DHT`, `Keypad` – written for ProtoSim IoT (MIT). They implement the
  public API of the well-known Arduino libraries of the same name, so ordinary sketches compile unchanged,
  but they are independent implementations (not copies of the originals).
