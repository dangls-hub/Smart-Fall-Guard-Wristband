#pragma once

#include <stdint.h>
#include "mpu6050_driver.h"

struct Thresholds {
    float freeFallG = 0.5f;
    float impactG = 2.8f;
    float postureDegrees = 45.0f;
    uint32_t inactivityMs = 3000;
};

enum class FallState { Idle, FreeFall, Impact, Inactivity, LocalAlarm };

struct FallEvent {
    uint32_t impactMs;
    uint32_t confirmedMs;
    float peakG;
    float pitchDegrees;
};

class FallDetector {
public:
    static constexpr uint32_t alarmDurationMs = 15000;

    void sample(uint32_t now, const MotionData& motion);
    bool tick(uint32_t now, bool cancel, FallEvent& event);
    void sampleGap();
    bool calibrated() const { return calibrationSamples_ == 100; }
    FallState state() const { return state_; }
    const Thresholds& thresholds() const { return settings_; }
    void setThresholds(const Thresholds& settings) { settings_ = settings; }

private:
    struct Vector { float x = 0; float y = 0; float z = 0; };

    static float length(Vector v);
    static Vector unit(Vector v);
    static float angle(Vector a, Vector b);
    void calibrate(Vector gravity, Vector gyro, bool still);
    void resetCandidate();

    Thresholds settings_;
    Thresholds active_;
    FallState state_ = FallState::Idle;
    uint16_t calibrationSamples_ = 0;
    Vector bias_;
    Vector gravity_;
    Vector reference_;
    Vector beforeFall_;
    bool referenceReady_ = false;
    bool hasPrevious_ = false;
    bool still_ = false;
    bool alarmStarted_ = false;
    uint32_t lastSampleMs_ = 0;
    uint32_t phaseMs_ = 0;
    uint32_t stillSinceMs_ = 0;
    uint32_t alarmStartedMs_ = 0;
    FallEvent candidate_{};
};
