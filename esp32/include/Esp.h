#pragma once
#include <stdint.h>
class EspClass {
public:
  void restart();
  uint32_t getFreeHeap() { return 280000; }
  uint32_t getHeapSize() { return 320000; }
  const char *getChipModel() { return "ESP32-D0WDQ6 (ProtoSim IoT)"; }
  uint8_t getChipRevision() { return 3; }
  uint32_t getCpuFreqMHz() { return 240; }
  uint64_t getEfuseMac() { return 0x1A2B3C4D5E6FULL; }
};
extern EspClass ESP;
