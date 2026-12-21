#include <Wire.h>
#include "device_network.h"

constexpr uint8_t kBuzzer = D5;
constexpr uint8_t kCancel = D6;
constexpr uint8_t kLed = D7;
constexpr uint32_t kSamplePeriodMs = 20;
constexpr uint32_t kDebounceMs = 30;

FallDetector detector;
OfflineQueue queue;
MotionData latest{};

bool sensorReady;
bool goodSample;
bool buttonRaw;
bool buttonStable;
bool finding;
bool sound;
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

void setOutputs(bool on) {
    if (sound == on) {
        return;
    }
    sound = on;
    digitalWrite(kLed, on ? HIGH : LOW);
    if (on) {
        tone(kBuzzer, 2000);
    } else {
        noTone(kBuzzer);
    }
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

void updateOutputs(uint32_t now) {
    const bool alarm = detector.state() == FallState::LocalAlarm;
    if (alarm && !hadAlarm) {
        makeEventId(currentId);
        finding = false;
        patternStartedMs = now;
        Serial.printf("[ALARM] %s, cancel window 15000 ms\n", currentId);
    }
    hadAlarm = alarm;
    const uint32_t elapsed = now - patternStartedMs;
    if (finding && elapsed >= 900) {
        finding = false;
    }
    if (alarm) {
        setOutputs(elapsed % 500 < 250);
    } else {
        setOutputs(finding && elapsed % 300 < 120);
    }
}

void restartSensor(uint32_t now) {
    lastSensorInitMs = now;
    sensorReady = initMPU6050() && startMpuFifo();
    Serial.println(sensorReady ? F("[IMU] Ready; keep the sensor still for calibration")
                              : F("[IMU] Initialization failed"));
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
        detector.sample(lastSampleMs, latest);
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
    pinMode(kLed, OUTPUT);
    pinMode(kBuzzer, OUTPUT);
    digitalWrite(kLed, LOW);
    digitalWrite(kBuzzer, LOW);
    buttonRaw = digitalRead(kCancel) == LOW;
    buttonStable = buttonRaw;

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

    Wire.begin(D2, D1);
    Wire.setClock(100000);
    restartSensor(millis());
    network.begin();
    lastReportMs = millis();
}

void loop() {
    const uint32_t now = millis();
    readMotion(now);
    updateOutputs(now);

    if (wasCancelPressed(now) && detector.state() == FallState::LocalAlarm) {
        cancelAlarm(nullptr);
        Serial.println(F("[ALARM] Canceled locally"));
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
        Serial.println();
        validSamples = readErrors = fifoOverflows = 0;
        lastReportMs = now;
    }

    const MotionData* current = goodSample && now - lastSampleMs < 200 ? &latest : nullptr;
    network.poll(now, detector.state() == FallState::Idle && !finding, current);
    yield();
}
