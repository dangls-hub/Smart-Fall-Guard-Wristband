// SP2-HW-01: serial acquisition check for the production sketch.
#include <Wire.h>
#include "mpu6050_driver.h"

constexpr uint32_t kSamplePeriodMs = 20;
constexpr uint32_t kReportPeriodMs = 1000;

bool sensorReady;
uint32_t lastSampleSlotMs;
uint32_t lastReportMs;
unsigned int validSamples;
unsigned int failedReads;
unsigned int missedSlots;
MotionData latestSample{};

void setup() {
    Serial.begin(115200);
    Wire.begin(D2, D1);
    Wire.setClock(100000);
    sensorReady = initMPU6050();
    Serial.println(sensorReady ? F("MPU6050 ready. Checking the 50 Hz sampling loop.")
                               : F("MPU6050 init failed. Check I2C and reset the board."));
    lastSampleSlotMs = millis();
    lastReportMs = lastSampleSlotMs;
}

void loop() {
    if (!sensorReady) {
        delay(10);
        return;
    }

    const uint32_t now = millis();
    const uint32_t elapsedSlots = (now - lastSampleSlotMs) / kSamplePeriodMs;
    if (elapsedSlots > 0) {
        lastSampleSlotMs += elapsedSlots * kSamplePeriodMs;
        missedSlots += elapsedSlots - 1;
        if (readMPU6050(latestSample)) {
            ++validSamples;
        } else {
            ++failedReads;
        }
    }

    const uint32_t windowMs = now - lastReportMs;
    if (windowMs >= kReportPeriodMs) {
        Serial.printf("window_ms=%lu samples=%u read_errors=%u missed_slots=%u",
                      static_cast<unsigned long>(windowMs), validSamples, failedReads, missedSlots);
        if (validSamples > 0) {
            Serial.printf(" ax_g=%.3f ay_g=%.3f az_g=%.3f svm_g=%.3f pitch_accel_deg=%.1f"
                          " gx_dps=%.1f gy_dps=%.1f gz_dps=%.1f",
                          latestSample.ax, latestSample.ay, latestSample.az, latestSample.svm,
                          latestSample.accelPitchDegrees, latestSample.gx, latestSample.gy,
                          latestSample.gz);
        }
        Serial.println();
        lastReportMs = now;
        validSamples = 0;
        failedReads = 0;
        missedSlots = 0;
    }
}
