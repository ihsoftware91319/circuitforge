#pragma once
#include "Print.h"
class Stream : public Print {
public:
  virtual int available() = 0;
  virtual int read() = 0;
  virtual int peek() { return -1; }
  void setTimeout(unsigned long ms) { timeout = ms; }
  String readString();
  String readStringUntil(char terminator);
  long parseInt();
  float parseFloat();
  size_t readBytes(char *buffer, size_t length);
  size_t readBytesUntil(char terminator, char *buffer, size_t length);
protected:
  int timedRead();
  unsigned long timeout = 1000;
};
