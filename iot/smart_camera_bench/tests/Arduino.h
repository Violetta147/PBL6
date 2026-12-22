#pragma once

#include <cstdint>
#include <cstdlib>
#include <string>

using std::uint8_t;
using std::int8_t;
struct __FlashStringHelper {};
#define F(x) reinterpret_cast<const __FlashStringHelper*>(x)

constexpr int HIGH = 1, LOW = 0, OUTPUT = 1;
inline unsigned long now_ms = 0;
inline int levels[20]{};
inline void pinMode(int, int) {}
inline void digitalWrite(int pin, int value) { levels[pin] = value; }
inline unsigned long millis() { return now_ms; }

struct FakeSerial {
  std::string input, output;
  void begin(int baud) { if (baud != 115200) std::abort(); }
  bool available() { return !input.empty(); }
  char read() {
    char byte = input.front();
    input.erase(0, 1);
    return byte;
  }
  void print(const __FlashStringHelper* s) { output += reinterpret_cast<const char*>(s); }
  void print(char c) { output += c; }
  void print(unsigned long n) { output += std::to_string(n); }
  template<class T> void println(T v) { print(v); print('\n'); }
};
inline FakeSerial Serial;
