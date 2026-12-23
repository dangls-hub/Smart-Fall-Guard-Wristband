#include "fall_detection.h"
#include <math.h>

namespace {
constexpr float kRadians = 0.01745329252f;
constexpr uint32_t kImpactWindowMs = 500;
constexpr uint32_t kPostureWindowMs = 1500;
constexpr uint32_t kInactivityGraceMs = 5000;
constexpr uint32_t kMaxSampleGapMs = 80;
}

float FallDetector::length(Vector v) {
    return sqrtf(v.x * v.x + v.y * v.y + v.z * v.z);
}

FallDetector::Vector FallDetector::unit(Vector v) {
    const float size = length(v);
    return size > 0.001f ? Vector{v.x / size, v.y / size, v.z / size} : Vector{};
}

float FallDetector::angle(Vector a, Vector b) {
    const float cosine = a.x * b.x + a.y * b.y + a.z * b.z;
    return acosf(fminf(1.0f, fmaxf(-1.0f, cosine))) / kRadians;
}

void FallDetector::calibrate(Vector gravity, Vector gyro, bool still) {
    if (!still) {
        calibrationSamples_ = 0;
        gravity_ = {};
        bias_ = {};
        return;
    }
    ++calibrationSamples_;
    gravity_ = {gravity_.x + gravity.x, gravity_.y + gravity.y, gravity_.z + gravity.z};
    bias_ = {bias_.x + gyro.x, bias_.y + gyro.y, bias_.z + gyro.z};
    if (calibrated()) {
        gravity_ = unit(gravity_);
        bias_ = {bias_.x / 100, bias_.y / 100, bias_.z / 100};
        reference_ = gravity_;
        referenceReady_ = true;
    }
}

void FallDetector::resetCandidate() {
    state_ = FallState::Idle;
    still_ = false;
    alarmStarted_ = false;
}

void FallDetector::sampleGap() {
    hasPrevious_ = false;
    if (!calibrated()) {
        calibrate({}, {}, false);
    }
    if (state_ != FallState::LocalAlarm) {
        resetCandidate();
        referenceReady_ = false;
    }
}

void FallDetector::sample(uint32_t now, const MotionData& motion) {
    const Vector accel{motion.ax, motion.ay, motion.az};
    const Vector measuredGyro{motion.gx, motion.gy, motion.gz};
    if (!isfinite(length(accel)) || !isfinite(length(measuredGyro)) || !isfinite(motion.svm)) {
        sampleGap();
        return;
    }

    const uint32_t dtMs = hasPrevious_ ? now - lastSampleMs_ : 0;
    if (dtMs > kMaxSampleGapMs) {
        sampleGap();
    }
    const float seconds = hasPrevious_ ? dtMs * 0.001f : 0;
    lastSampleMs_ = now;
    hasPrevious_ = true;

    const bool nearOneG = fabsf(motion.svm - 1.0f) < 0.15f;
    if (!calibrated()) {
        calibrate(accel, measuredGyro, nearOneG && length(measuredGyro) < 8.0f);
        return;
    }

    const Vector omega{measuredGyro.x - bias_.x, measuredGyro.y - bias_.y, measuredGyro.z - bias_.z};
    const float dtRad = seconds * kRadians;
    const Vector previous = gravity_;
    gravity_ = unit({
        previous.x - dtRad * (omega.y * previous.z - omega.z * previous.y),
        previous.y - dtRad * (omega.z * previous.x - omega.x * previous.z),
        previous.z - dtRad * (omega.x * previous.y - omega.y * previous.x),
    });
    if (nearOneG) {
        const Vector measured = unit(accel);
        const float weight = seconds > 0 ? seconds / (0.15f + seconds) : 1.0f;
        gravity_ = unit({
            gravity_.x + weight * (measured.x - gravity_.x),
            gravity_.y + weight * (measured.y - gravity_.y),
            gravity_.z + weight * (measured.z - gravity_.z),
        });
    }

    const bool steady = nearOneG && length(omega) < 15.0f;
    const uint32_t elapsed = now - phaseMs_;
    switch (state_) {
    case FallState::Idle:
        if (steady) {
            reference_ = gravity_;
            referenceReady_ = true;
        }
        if (referenceReady_ && motion.svm < settings_.freeFallG) {
            active_ = settings_;
            beforeFall_ = reference_;
            phaseMs_ = now;
            state_ = FallState::FreeFall;
        }
        break;
    case FallState::FreeFall:
        if (elapsed > kImpactWindowMs) {
            resetCandidate();
        } else if (motion.svm > active_.impactG) {
            candidate_ = {now, 0, motion.svm, 0};
            phaseMs_ = now;
            state_ = FallState::Impact;
        }
        break;
    case FallState::Impact:
        candidate_.peakG = fmaxf(candidate_.peakG, motion.svm);
        if (elapsed > kPostureWindowMs) {
            resetCandidate();
        } else if (nearOneG && angle(beforeFall_, gravity_) >= active_.postureDegrees) {
            phaseMs_ = now;
            state_ = FallState::Inactivity;
        }
        break;
    case FallState::Inactivity:
        if (elapsed > active_.inactivityMs + kInactivityGraceMs) {
            resetCandidate();
        } else if (steady && angle(beforeFall_, gravity_) >= active_.postureDegrees) {
            if (!still_) {
                stillSinceMs_ = now;
                still_ = true;
            } else if (now - stillSinceMs_ >= active_.inactivityMs) {
                candidate_.pitchDegrees = atan2f(-gravity_.x, hypotf(gravity_.y, gravity_.z)) / kRadians;
                state_ = FallState::LocalAlarm;
            }
        } else {
            still_ = false;
        }
        break;
    case FallState::LocalAlarm:
        break;
    }
}

bool FallDetector::tick(uint32_t now, bool cancel, FallEvent& event) {
    if (state_ != FallState::LocalAlarm) {
        return false;
    }
    if (cancel) {
        resetCandidate();
        return false;
    }
    if (!alarmStarted_) {
        alarmStartedMs_ = now;
        alarmStarted_ = true;
    }
    if (now - alarmStartedMs_ < alarmDurationMs) {
        return false;
    }
    event = candidate_;
    event.confirmedMs = now;
    resetCandidate();
    return true;
}
