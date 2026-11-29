// Arduino String (subset sufficient for typical sketches).
#pragma once
#include <stdint.h>
#include <string.h>
#include <stdlib.h>

class __FlashStringHelper;
class String {
public:
  String(const char *s = "");
  String(const String &s);
  String(String &&s);
  explicit String(char c);
  String(int v, unsigned char base = 10);
  String(unsigned int v, unsigned char base = 10);
  String(long v, unsigned char base = 10);
  String(unsigned long v, unsigned char base = 10);
  String(float v, unsigned int decimals = 2);
  String(double v, unsigned int decimals = 2);
  ~String();
  String &operator=(const String &s);
  String &operator=(String &&s);
  String &operator=(const char *s);
  String &operator+=(const String &s) { concat(s); return *this; }
  String &operator+=(const char *s) { concat(s); return *this; }
  String &operator+=(char c) { concat(c); return *this; }
  String &operator+=(int v) { concat(String(v)); return *this; }
  String &operator+=(unsigned int v) { concat(String(v)); return *this; }
  String &operator+=(long v) { concat(String(v)); return *this; }
  String &operator+=(unsigned long v) { concat(String(v)); return *this; }
  String &operator+=(float v) { concat(String(v)); return *this; }
  String &operator+=(double v) { concat(String(v)); return *this; }
  bool concat(const String &s);
  bool concat(const char *s);
  bool concat(char c);
  unsigned int length() const { return len; }
  const char *c_str() const { return buf; }
  char charAt(unsigned int i) const { return i < len ? buf[i] : 0; }
  char operator[](unsigned int i) const { return charAt(i); }
  char &operator[](unsigned int i);
  void setCharAt(unsigned int i, char c) { if (i < len) buf[i] = c; }
  bool equals(const String &s) const { return len == s.len && strcmp(buf, s.buf) == 0; }
  bool equals(const char *s) const { return strcmp(buf, s ? s : "") == 0; }
  bool equalsIgnoreCase(const String &s) const;
  bool operator==(const String &s) const { return equals(s); }
  bool operator==(const char *s) const { return equals(s); }
  bool operator!=(const String &s) const { return !equals(s); }
  bool operator!=(const char *s) const { return !equals(s); }
  bool operator<(const String &s) const { return strcmp(buf, s.buf) < 0; }
  bool startsWith(const String &s) const { return len >= s.len && strncmp(buf, s.buf, s.len) == 0; }
  bool endsWith(const String &s) const { return len >= s.len && strcmp(buf + len - s.len, s.buf) == 0; }
  int indexOf(char c, unsigned int from = 0) const;
  int indexOf(const String &s, unsigned int from = 0) const;
  int lastIndexOf(char c) const;
  String substring(unsigned int from) const { return substring(from, len); }
  String substring(unsigned int from, unsigned int to) const;
  void replace(const String &find, const String &with);
  void remove(unsigned int index, unsigned int count = (unsigned int)-1);
  void toLowerCase();
  void toUpperCase();
  void trim();
  long toInt() const { return atol(buf); }
  float toFloat() const { return (float)atof(buf); }
  double toDouble() const { return atof(buf); }
  bool isEmpty() const { return len == 0; }
  void reserve(unsigned int n);
  void getBytes(unsigned char *b, unsigned int n) const { if (n) { strncpy((char *)b, buf, n - 1); b[n - 1] = 0; } }
  void toCharArray(char *b, unsigned int n) const { getBytes((unsigned char *)b, n); }
private:
  void set(const char *s, unsigned int n);
  char *buf; unsigned int len, cap;
};
String operator+(const String &a, const String &b);
String operator+(const String &a, const char *b);
String operator+(const char *a, const String &b);
String operator+(const String &a, char b);
String operator+(const String &a, int b);
String operator+(const String &a, unsigned int b);
String operator+(const String &a, long b);
String operator+(const String &a, unsigned long b);
String operator+(const String &a, float b);
String operator+(const String &a, double b);
