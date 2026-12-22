// Host adapter. One request per line, prefixed with a simulated millisecond clock.
#include <cassert>
#include <iostream>
#include "../UnoBench/UnoBench.ino"

int main() {
  setup();
  assert(axes[0].motor.pin == -1 && axes[1].motor.pin == -1);
  std::string request;
  while (std::cin >> now_ms && std::getline(std::cin, request)) {
    Serial.output.clear();
    Serial.input = request.substr(1) + "\n";
    while (Serial.available()) loop();
    for (int i = 0; i < 2; ++i) {
      assert(axes[i].motor.pin == (axes[i].attached ? 9 + i : -1));
      if (axes[i].attached) assert(axes[i].motor.pulse == axes[i].lastPulse);
    }
    int mask = levels[3] | (levels[5] << 1) | (levels[6] << 2);
    std::cout << Serial.output << "RGB " << mask << std::endl;
  }
}
