#include <Arduino.h>
#include <Servo.h>
#include <stdlib.h>
#include <string.h>

constexpr uint8_t RGB_PINS[] = {3, 5, 6};
constexpr uint8_t SERVO_PINS[] = {9, 10};
constexpr unsigned long WATCHDOG_MS = 1000;
constexpr unsigned long STEP_INTERVAL_MS = 150;
constexpr int MAX_STEP_US = 20;

struct Axis {
  Servo motor;
  bool attached = false;
  bool armed = false;
  int lowPulse = 0;
  int highPulse = 0;
  int lastPulse = 0;
};
Axis axes[2];
unsigned long lastHeartbeat = 0;
unsigned long lastMove = 0;
unsigned long lastSeq = 0;
char line[80];
uint8_t used = 0;
bool discardLine = false;
bool seenCR = false;
bool timedOut = false;
bool sessionReady = false;

uint8_t armedMask() {
  return (axes[0].armed ? 1 : 0) | (axes[1].armed ? 2 : 0);
}

void okPrefix(unsigned long seq) {
  Serial.print(F("OK "));
  Serial.print(seq);
  Serial.print(' ');
}

void axisAck(unsigned long seq, const __FlashStringHelper* action, int8_t index) {
  okPrefix(seq);
  Serial.print(action);
  Serial.print(index == 0 ? F(" PAN ") : F(" TILT "));
  Serial.println((unsigned long)axes[index].lastPulse);
}

void rgb(uint8_t mask) {
  for (uint8_t i = 0; i < 3; ++i) {
    digitalWrite(RGB_PINS[i], mask & (1 << i) ? HIGH : LOW);
  }
}

int8_t axisIndex(const char* name) {
  if (!strcmp(name, "PAN")) return 0;
  if (!strcmp(name, "TILT")) return 1;
  return -1;
}

bool anyArmed() {
  return armedMask() != 0;
}

void holdAxes() {
  for (Axis& axis : axes) axis.armed = false;
}

void reply(bool ok, unsigned long seq, const __FlashStringHelper* detail) {
  Serial.print(ok ? F("OK ") : F("ERR "));
  Serial.print(seq);
  Serial.print(' ');
  Serial.println(detail);
}

bool number(const char* value, unsigned long& out) {
  if (!value || !*value || strlen(value) > 9) return false;
  for (const char* p = value; *p; ++p) {
    if (*p < '0' || *p > '9') return false;
  }
  out = strtoul(value, nullptr, 10);
  return true;
}

void checkTimeout() {
  if (anyArmed() && millis() - lastHeartbeat >= WATCHDOG_MS) {
    // Hold the last commanded pulse. The load can drop if torque is removed.
    holdAxes();
    timedOut = true;
    rgb(1);
    Serial.println(F("EVENT TIMEOUT HOLD"));
  }
}

void handleLine() {
  char* seqText = strtok(line, " ");
  char* command = strtok(nullptr, " ");
  char* args[4];
  uint8_t count = 0;
  for (char* arg = strtok(nullptr, " "); arg; arg = strtok(nullptr, " ")) {
    if (count == 4) {
      reply(false, 0, F("ARGS"));
      return;
    }
    args[count++] = arg;
  }

  unsigned long seq;
  if (!number(seqText, seq) || !command) {
    reply(false, 0, F("FORMAT"));
    return;
  }
  if (seq == 0 && !strcmp(command, "HELLO") && count == 0) {
    sessionReady = !axes[0].attached && !axes[1].attached;
    Serial.print(F("OK 0 BENCH_V3 "));
    Serial.println(lastSeq);
    return;
  }
  if (seq > 0 && !strcmp(command, "STOP") && count == 0) {
    holdAxes();
    sessionReady = false;
    if (seq > lastSeq) lastSeq = seq;
    rgb(timedOut ? 1 : 0);
    reply(true, seq, F("HOLD"));
    return;
  }
  if (seq <= lastSeq) {
    reply(false, seq, F("STALE_SEQUENCE"));
    return;
  }
  lastSeq = seq;
  if (!strcmp(command, "STATUS") && count == 0) {
    okPrefix(seq);
    Serial.print(F("STATUS "));
    if (timedOut) Serial.print(F("TIMEOUT "));
    else if (anyArmed()) Serial.print(F("ARMED "));
    else if (axes[0].attached || axes[1].attached) Serial.print(F("HOLD "));
    else Serial.print(F("IDLE "));
    Serial.print((unsigned long)axes[0].lastPulse);
    Serial.print(' ');
    Serial.println((unsigned long)axes[1].lastPulse);
    return;
  }
  if (!strcmp(command, "LED") && count == 1) {
    unsigned long mask;
    if (!number(args[0], mask) || mask > 7) {
      reply(false, seq, F("RGB_MASK"));
      return;
    }
    if (timedOut || anyArmed()) {
      reply(false, seq, F("LED_LOCKED"));
      return;
    }
    rgb(mask);
    okPrefix(seq);
    Serial.print(F("LED "));
    Serial.println(mask);
    return;
  }
  if (!strcmp(command, "ARM") && count == 4) {
    unsigned long low, center, high;
    const int8_t index = axisIndex(args[0]);
    if (index < 0 || !number(args[1], low) || !number(args[2], center) ||
        !number(args[3], high) || low < 1000 || high > 2000 ||
        low >= center || center >= high || center - low != high - center ||
        center - low < 5 || center - low > MAX_STEP_US) {
      reply(false, seq, F("ARM_RANGE_OR_STATE"));
      return;
    }
    Axis& axis = axes[index];
    if (!sessionReady || timedOut || axis.attached) {
      reply(false, seq, F("RESET_WITH_SERVO_POWER_OFF"));
      return;
    }
    axis.lowPulse = (int)low;
    axis.highPulse = (int)high;
    // Static Servo objects, AVR Servo 1.2.2. Set the first pulse before enabling output.
    axis.lastPulse = (int)center;
    axis.motor.writeMicroseconds(axis.lastPulse);
    axis.motor.attach(SERVO_PINS[index]);
    axis.attached = true;
    axis.armed = true;
    lastHeartbeat = lastMove = millis();
    axisAck(seq, F("ARM"), index);
    return;
  }
  if (!strcmp(command, "PING") && count == 0) {
    if (anyArmed()) lastHeartbeat = millis();
    okPrefix(seq);
    Serial.print(F("PING "));
    Serial.println((unsigned long)armedMask());
    return;
  }
  if (!strcmp(command, "MOVE") && count == 2) {
    unsigned long pulse;
    const int8_t index = axisIndex(args[0]);
    if (index < 0 || !axes[index].armed) {
      reply(false, seq, F("NOT_ARMED"));
      return;
    }
    Axis& axis = axes[index];
    if (!number(args[1], pulse) || pulse < (unsigned long)axis.lowPulse ||
        pulse > (unsigned long)axis.highPulse || abs((int)pulse - axis.lastPulse) > MAX_STEP_US ||
        millis() - lastMove < STEP_INTERVAL_MS) {
      reply(false, seq, F("MOVE_RANGE_OR_RATE"));
      return;
    }
    axis.lastPulse = (int)pulse;
    axis.motor.writeMicroseconds(axis.lastPulse);
    lastMove = millis();
    axisAck(seq, F("MOVE"), index);
    return;
  }
  reply(false, seq, F("BAD_COMMAND"));
}

void setup() {
  for (uint8_t pin : RGB_PINS) pinMode(pin, OUTPUT);
  rgb(0);
  for (uint8_t pin : SERVO_PINS) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  Serial.begin(115200);
}

void loop() {
  checkTimeout();
  // Bound time spent consuming serial input before the next watchdog check.
  for (uint8_t i = 0; i < 16 && Serial.available(); ++i) {
    char byte = (char)Serial.read();
    if (byte == '\n') {
      if (discardLine) reply(false, 0, F("INVALID_LINE"));
      else if (used) {
        line[used] = '\0';
        checkTimeout();
        handleLine();
      }
      used = 0;
      discardLine = false;
      seenCR = false;
    } else if (seenCR) {
      discardLine = true;
    } else if (byte == '\r') {
      seenCR = true;
    } else if (!discardLine) {
      if (byte < ' ' || byte > '~' || used >= sizeof(line) - 1) discardLine = true;
      else line[used++] = byte;
    }
  }
}
