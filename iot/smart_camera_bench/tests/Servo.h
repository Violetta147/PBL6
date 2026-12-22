#pragma once

#include <cassert>

class Servo {
 public:
  int pulse = -1, pin = -1;
  void writeMicroseconds(int p) { pulse = p; }
  void attach(int x) {
    assert(pulse >= 1000 && pulse <= 2000);
    pin = x;
  }
};
