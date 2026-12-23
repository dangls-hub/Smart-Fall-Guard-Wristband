#include <Wire.h>
#include "device_network.h"

#if __has_include("board_pins.h")
#include "board_pins.h"
#else
#define FALLGUARD_I2C_SDA D2
#define FALLGUARD_I2C_SCL D1
#define FALLGUARD_BUZZER D5
#define FALLGUARD_CANCEL D6
#define FALLGUARD_LED D7
#define FALLGUARD_LED_ACTIVE_LOW false
#endif

enum class BuzzerMode { ActiveHigh, ActiveLow, Passive };
#ifndef FALLGUARD_BUZZER_MODE
#define FALLGUARD_BUZZER_MODE BuzzerMode::Passive
#endif

constexpr uint8_t kBuzzer = FALLGUARD_BUZZER;
constexpr BuzzerMode kBuzzerMode = FALLGUARD_BUZZER_MODE;
constexpr uint8_t kBuzzerOn = kBuzzerMode == BuzzerMode::ActiveLow ? LOW : HIGH;
constexpr uint8_t kBuzzerOff = kBuzzerMode == BuzzerMode::ActiveLow ? HIGH : LOW;
constexpr uint8_t kCancel = FALLGUARD_CANCEL;
constexpr uint8_t kLed = FALLGUARD_LED;
constexpr uint8_t kLedOn = FALLGUARD_LED_ACTIVE_LOW ? LOW : HIGH;
constexpr uint8_t kLedOff = FALLGUARD_LED_ACTIVE_LOW ? HIGH : LOW;
constexpr uint32_t kSamplePeriodMs = 20;
constexpr uint32_t kDebounceMs = 30;

static_assert(FALLGUARD_I2C_SDA != FALLGUARD_I2C_SCL, "I2C pins must differ");
static_assert(FALLGUARD_I2C_SDA != kBuzzer && FALLGUARD_I2C_SDA != kCancel && FALLGUARD_I2C_SDA != kLed &&
              FALLGUARD_I2C_SCL != kBuzzer && FALLGUARD_I2C_SCL != kCancel && FALLGUARD_I2C_SCL != kLed,
              "I2C cannot share a pin with the buzzer, button or LED");
static_assert(kBuzzer != D0 || kBuzzerMode != BuzzerMode::Passive, "D0 requires an active buzzer");

FallDetector detector;
OfflineQueue queue;
MotionData latest{};

bool sensorReady;
bool goodSample;
bool buttonRaw;
bool buttonStable;
bool finding;
bool ledOn;
bool buzzerOn;
bool hadAlarm;
uint32_t buttonChangedMs;
uint32_t patternStartedMs;
uint32_t lastFifoReadMs;
uint32_t lastSampleMs;
uint32_t lastReportMs;
uint32_t lastSensorInitMs;
unsigned validSamples;
unsigned readErrors;
unsigned fifoOverflows;
char currentId[37]{};

#ifdef FALLGUARD_SERIAL_TEST
enum class OutputTest { None, Alarm, Led, Buzzer };
OutputTest outputTest;
uint32_t serialTestStartedMs;
float minSvmG;
float maxSvmG;
#endif

void setOutputs(bool led, bool buzzer) {
    if (ledOn != led) {
        ledOn = led;
        digitalWrite(kLed, led ? kLedOn : kLedOff);
    }
    if (buzzerOn == buzzer) {
        return;
    }
    buzzerOn = buzzer;
    if (kBuzzerMode != BuzzerMode::Passive) {
        digitalWrite(kBuzzer, buzzer ? kBuzzerOn : kBuzzerOff);
    } else if (buzzer) {
        tone(kBuzzer, 2000);
    } else {
        noTone(kBuzzer);
    }
}

void setOutputs(bool on) {
    setOutputs(on, on);
}

bool cancelAlarm(const char* eventId) {
    if (detector.state() == FallState::LocalAlarm && eventId && strcmp(eventId, currentId) != 0) {
        return false;
    }
    FallEvent ignored{};
    detector.tick(millis(), true, ignored);
    finding = false;
    setOutputs(false);
    return true;
}

bool findDevice() {
    if (detector.state() == FallState::LocalAlarm || finding) {
        return false;
    }
    patternStartedMs = millis();
    finding = true;
    setOutputs(true);
    return true;
}

DeviceNetwork network(queue, detector, cancelAlarm, findDevice);

void makeEventId(char (&text)[37]) {
    const uint32_t first = ESP.random();
    const uint32_t second = ESP.random();
    const uint32_t third = ESP.random();
    const uint32_t fourth = ESP.random();
    snprintf(text, sizeof(text), "%08lx-%04x-%04x-%04x-%04x%08lx",
             static_cast<unsigned long>(first), static_cast<unsigned>(second >> 16),
             static_cast<unsigned>((second & 0x0fff) | 0x4000),
             static_cast<unsigned>(((third >> 16) & 0x3fff) | 0x8000),
             static_cast<unsigned>(third & 0xffff), static_cast<unsigned long>(fourth));
}

bool wasCancelPressed(uint32_t now) {
    const bool pressed = digitalRead(kCancel) == LOW;
    if (pressed != buttonRaw) {
        buttonRaw = pressed;
        buttonChangedMs = now;
    }
    if (pressed != buttonStable && now - buttonChangedMs >= kDebounceMs) {
        buttonStable = pressed;
        return pressed;
    }
    return false;
}

#ifdef FALLGUARD_SERIAL_TEST
void pollSerialTest(uint32_t now) {
    static char input[sizeof("test buzzer")];
    static size_t length;
    for (unsigned remaining = sizeof(input); remaining && Serial.available(); --remaining) {
        const char byte = static_cast<char>(Serial.read());
        if (byte == '\r' || byte == '\n') {
            OutputTest requested = OutputTest::None;
            if (length < sizeof(input)) {
                input[length] = '\0';
                if (strcmp(input, "test alarm") == 0) {
                    requested = OutputTest::Alarm;
                } else if (strcmp(input, "test led") == 0) {
                    requested = OutputTest::Led;
                } else if (strcmp(input, "test buzzer") == 0) {
                    requested = OutputTest::Buzzer;
                }
            }
            length = 0;
            if (requested != OutputTest::None) {
                if (outputTest != OutputTest::None || finding || detector.state() != FallState::Idle) {
                    Serial.println(F("[TEST] Busy; retry when idle"));
                } else {
                    serialTestStartedMs = now;
                    outputTest = requested;
                    Serial.println(F("[TEST] Alarm started; press cancel within 15 seconds"));
                }
            }
        } else if (length < sizeof(input)) {
            input[length++] = byte;
        }
    }
}
#endif

void updateOutputs(uint32_t now) {
    const bool alarm = detector.state() == FallState::LocalAlarm;
    if (alarm && !hadAlarm) {
        makeEventId(currentId);
        finding = false;
        patternStartedMs = now;
#ifdef FALLGUARD_SERIAL_TEST
        outputTest = OutputTest::None;
#endif
        Serial.printf("[ALARM] %s, cancel window 15000 ms\n", currentId);
    }
    hadAlarm = alarm;
    const uint32_t elapsed = now - patternStartedMs;
    if (finding && elapsed >= 900) {
        finding = false;
    }
    if (alarm) {
        setOutputs(elapsed % 500 < 250);
        return;
    }
#ifdef FALLGUARD_SERIAL_TEST
    if (outputTest != OutputTest::None) {
        const uint32_t testElapsed = now - serialTestStartedMs;
        if (testElapsed < FallDetector::alarmDurationMs) {
            const bool on = testElapsed % 500 < 250;
            setOutputs(on && outputTest != OutputTest::Buzzer, on && outputTest != OutputTest::Led);
            return;
        }
        outputTest = OutputTest::None;
        Serial.println(F("[TEST] Alarm finished"));
    }
#endif
    setOutputs(finding && elapsed % 300 < 120);
}

void restartSensor(uint32_t now) {
    lastSensorInitMs = now;
    if (digitalRead(FALLGUARD_I2C_SDA) == LOW && digitalRead(FALLGUARD_I2C_SCL) == HIGH) {
        // ESP8266 Wire.status() clocks a device that still holds SDA after a reset.
        const uint8_t busStatus = Wire.status();
        Serial.printf("[IMU] I2C bus clear status=%u\n", static_cast<unsigned>(busStatus));
    }
    sensorReady = initMPU6050() && startMpuFifo();
    if (sensorReady) {
        Serial.println(F("[IMU] Ready; keep the sensor still for calibration"));
        return;
    }
    const int sdaLevel = digitalRead(FALLGUARD_I2C_SDA);
    const int sclLevel = digitalRead(FALLGUARD_I2C_SCL);
    Wire.beginTransmission(0x68);
    const uint8_t probeResult = Wire.endTransmission();
    Serial.printf("[IMU] Initialization failed; SDA GPIO%u=%d SCL GPIO%u=%d address=0x68 Wire=%u\n",
                  static_cast<unsigned>(FALLGUARD_I2C_SDA), sdaLevel,
                  static_cast<unsigned>(FALLGUARD_I2C_SCL), sclLevel, static_cast<unsigned>(probeResult));
}

void loseSamples(uint32_t now) {
    detector.sampleGap();
    goodSample = false;
    sensorReady = startMpuFifo();
    if (!sensorReady) {
        lastSensorInitMs = now;
    }
}

void readMotion(uint32_t now) {
    if (!sensorReady) {
        if (now - lastSensorInitMs >= 3000 && detector.state() != FallState::LocalAlarm) {
            restartSensor(now);
        }
        return;
    }
    if (now - lastFifoReadMs < kSamplePeriodMs) {
        return;
    }
    lastFifoReadMs = now;
    uint16_t available;
    bool overflow;
    if (!mpuFifoSamples(available, overflow)) {
        ++readErrors;
        loseSamples(now);
        return;
    }
    if (overflow) {
        ++fifoOverflows;
        loseSamples(now);
        return;
    }

    // Reconstruct sample times from FIFO depth, using the sensor's nominal 50 Hz period.
    const uint16_t toRead = min(available, static_cast<uint16_t>(16));
    for (uint16_t i = 0; i < toRead; ++i) {
        if (!readMpuFifo(latest)) {
            ++readErrors;
            loseSamples(now);
            break;
        }
        const uint32_t estimate = now - (available - i - 1) * kSamplePeriodMs;
        const bool newer = !goodSample || static_cast<int32_t>(estimate - lastSampleMs) > 0;
        lastSampleMs = newer ? estimate : lastSampleMs + 1;
        const bool wasCalibrated = detector.calibrated();
#ifdef FALLGUARD_SERIAL_TEST
        const FallState previousState = detector.state();
        minSvmG = validSamples ? min(minSvmG, latest.svm) : latest.svm;
        maxSvmG = validSamples ? max(maxSvmG, latest.svm) : latest.svm;
#endif
        detector.sample(lastSampleMs, latest);
        network.recordSample(latest.svm);
#ifdef FALLGUARD_SERIAL_TEST
        if (detector.state() != previousState) {
            static const char* const names[] = {"Idle", "FreeFall", "Impact", "Inactivity", "LocalAlarm"};
            Serial.printf("[FALL] %s -> %s svm_g=%.3f\n", names[static_cast<unsigned>(previousState)],
                          names[static_cast<unsigned>(detector.state())], latest.svm);
        }
#endif
        if (!wasCalibrated && detector.calibrated()) {
            Serial.println(F("[IMU] Gyro calibration ready"));
        }
        goodSample = true;
        ++validSamples;
    }
}

void setup() {
    Serial.begin(115200);
    pinMode(kCancel, INPUT_PULLUP);
    digitalWrite(kLed, kLedOff);
    pinMode(kLed, OUTPUT);
    digitalWrite(kBuzzer, kBuzzerOff);
    pinMode(kBuzzer, OUTPUT);
    buttonRaw = digitalRead(kCancel) == LOW;
    buttonStable = buttonRaw;
#ifdef FALLGUARD_SERIAL_TEST
    Serial.println(F("[TEST] Send 'test alarm', 'test led' or 'test buzzer' at 115200 baud"));
#endif

    if (!queue.begin()) {
        Serial.println(F("[QUEUE] LittleFS unavailable; local alert remains available"));
    } else {
        char payload[180];
        JsonDocument data;
        Thresholds saved;
        if (queue.loadSettings(payload, sizeof(payload)) && !deserializeJson(data, payload) &&
            readThresholds(data.as<JsonObjectConst>(), saved)) {
            detector.setThresholds(saved);
        }
        Serial.printf("[QUEUE] Pending events: %u\n", static_cast<unsigned>(queue.size()));
    }

    Wire.begin(FALLGUARD_I2C_SDA, FALLGUARD_I2C_SCL);
    Wire.setClock(100000);
    restartSensor(millis());
    network.begin();
    lastReportMs = millis();
}

void loop() {
    const uint32_t now = millis();
    readMotion(now);
#ifdef FALLGUARD_SERIAL_TEST
    pollSerialTest(now);
#endif
    updateOutputs(now);

    if (wasCancelPressed(now)) {
#ifdef FALLGUARD_SERIAL_TEST
        Serial.println(F("[BUTTON] Cancel pressed"));
        if (outputTest != OutputTest::None) {
            outputTest = OutputTest::None;
            Serial.println(F("[TEST] Alarm canceled locally"));
        }
#endif
        if (detector.state() == FallState::LocalAlarm) {
            cancelAlarm(nullptr);
            Serial.println(F("[ALARM] Canceled locally"));
        }
    }
    FallEvent event{};
    if (detector.tick(now, false, event)) {
        updateOutputs(now);
        network.logLatency("A0", currentId, event.impactMs, now);
        network.logLatency("A1", currentId, event.confirmedMs, now);
        if (!network.storeEvent(currentId, event, now)) {
            Serial.println(F("[QUEUE] Event could not be saved. Existing events remain in flash."));
        }
    }
    updateOutputs(now);

    const uint32_t reportWindowMs = now - lastReportMs;
    if (reportWindowMs >= 1000) {
        Serial.printf("window_ms=%lu samples=%u read_errors=%u fifo_overflows=%u",
                      static_cast<unsigned long>(reportWindowMs), validSamples, readErrors, fifoOverflows);
        if (goodSample) {
            Serial.printf(" svm_g=%.3f pitch_accel_deg=%.1f gyro_dps=%.1f,%.1f,%.1f",
                          latest.svm, latest.accelPitchDegrees, latest.gx, latest.gy, latest.gz);
        }
#ifdef FALLGUARD_SERIAL_TEST
        if (validSamples) {
            Serial.printf(" svm_min_g=%.3f svm_max_g=%.3f", minSvmG, maxSvmG);
        }
#endif
        Serial.println();
        validSamples = readErrors = fifoOverflows = 0;
        lastReportMs = now;
    }

    const MotionData* current = goodSample && now - lastSampleMs < 200 ? &latest : nullptr;
    network.poll(now, detector.state() == FallState::Idle && !finding, current);
    yield();
}
