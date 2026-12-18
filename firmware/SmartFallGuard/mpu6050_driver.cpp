#include "mpu6050_driver.h"

#include <Arduino.h>
#include <Wire.h>
#include <math.h>

namespace {
constexpr uint8_t kAddress = 0x68;
constexpr uint8_t kSampleRateDivider = 0x19;
constexpr uint8_t kFilterConfig = 0x1A;
constexpr uint8_t kGyroConfig = 0x1B;
constexpr uint8_t kAccelConfig = 0x1C;
constexpr uint8_t kAccelData = 0x3B;
constexpr uint8_t kPowerManagement = 0x6B;
constexpr uint8_t kWhoAmI = 0x75;
constexpr float kAccelLsbPerG = 4096.0f;
constexpr float kGyroLsbPerDegreePerSecond = 65.5f;

bool writeRegister(uint8_t address, uint8_t value) {
    Wire.beginTransmission(kAddress);
    Wire.write(address);
    Wire.write(value);
    return Wire.endTransmission() == 0;
}

bool readRegisters(uint8_t address, uint8_t* data, uint8_t size) {
    Wire.beginTransmission(kAddress);
    Wire.write(address);
    if (Wire.endTransmission(false) != 0 || Wire.requestFrom(kAddress, size) != size) {
        return false;
    }

    for (uint8_t i = 0; i < size; ++i) {
        data[i] = Wire.read();
    }
    return true;
}

int16_t signedWord(const uint8_t* data) {
    const uint16_t value = (static_cast<uint16_t>(data[0]) << 8) | data[1];
    return static_cast<int16_t>(value);
}
}

bool initMPU6050() {
    uint8_t identity;
    if (!readRegisters(kWhoAmI, &identity, 1) || identity != kAddress) {
        return false;
    }

    // Clock from X gyro. DLPF_CFG=3 gives a 1 kHz base rate, divided by 20.
    if (!writeRegister(kPowerManagement, 0x01) ||
        !writeRegister(kFilterConfig, 0x03) ||
        !writeRegister(kSampleRateDivider, 19) ||
        !writeRegister(kGyroConfig, 0x08) ||  // +/-500 degrees/s
        !writeRegister(kAccelConfig, 0x10)) { // +/-8 g
        return false;
    }
    delay(100);
    return true;
}

bool readMPU6050(MotionData& data) {
    uint8_t raw[14];
    if (!readRegisters(kAccelData, raw, sizeof(raw))) {
        return false;
    }

    data.ax = signedWord(raw) / kAccelLsbPerG;
    data.ay = signedWord(raw + 2) / kAccelLsbPerG;
    data.az = signedWord(raw + 4) / kAccelLsbPerG;
    // Bytes 6 and 7 hold temperature.
    data.gx = signedWord(raw + 8) / kGyroLsbPerDegreePerSecond;
    data.gy = signedWord(raw + 10) / kGyroLsbPerDegreePerSecond;
    data.gz = signedWord(raw + 12) / kGyroLsbPerDegreePerSecond;
    const float yzSquared = data.ay * data.ay + data.az * data.az;
    data.svm = sqrtf(data.ax * data.ax + yzSquared);
    data.accelPitchDegrees = atan2f(-data.ax, sqrtf(yzSquared)) * RAD_TO_DEG;
    return true;
}
