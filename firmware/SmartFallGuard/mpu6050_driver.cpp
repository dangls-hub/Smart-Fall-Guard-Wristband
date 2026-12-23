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
constexpr uint8_t kAccelFilter6500 = 0x1D;
constexpr uint8_t kAccelData = 0x3B;
constexpr uint8_t kFifoChannels = 0x23;
constexpr uint8_t kInterruptStatus = 0x3A;
constexpr uint8_t kUserControl = 0x6A;
constexpr uint8_t kFifoCount = 0x72;
constexpr uint8_t kFifoData = 0x74;
constexpr uint8_t kFrameBytes = 12;
constexpr uint8_t kPowerManagement = 0x6B;
constexpr uint8_t kWhoAmI = 0x75;
constexpr uint8_t kMpu6050Id = 0x68;
constexpr uint8_t kMpu6515Id = 0x74;
constexpr uint16_t kMpu6050FifoBytes = 1024;
constexpr uint16_t kMpu6515FifoBytes = 512;
uint16_t fifoCapacity = kMpu6050FifoBytes;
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
    if (!readRegisters(kWhoAmI, &identity, 1)) {
        return false;
    }
    const bool isMpu6515 = identity == kMpu6515Id;
    if (identity != kMpu6050Id && !isMpu6515) {
        Serial.printf("[IMU] Unsupported WHO_AM_I=0x%02X\n", identity);
        return false;
    }
    fifoCapacity = isMpu6515 ? kMpu6515FifoBytes : kMpu6050FifoBytes;

    // Clock from X gyro. DLPF_CFG=3 gives a 1 kHz base rate, divided by 20.
    if (!writeRegister(kPowerManagement, 0x01) ||
        !writeRegister(kFilterConfig, 0x03) ||
        !writeRegister(kSampleRateDivider, 19) ||
        !writeRegister(kGyroConfig, 0x08) ||  // +/-500 degrees/s
        !writeRegister(kAccelConfig, 0x10) || // +/-8 g
        (isMpu6515 && !writeRegister(kAccelFilter6500, 0x03))) {
        return false;
    }
    delay(100);
    Serial.printf("[IMU] %s WHO_AM_I=0x%02X FIFO=%u bytes\n",
                  isMpu6515 ? "MPU6515" : "MPU6050", identity, fifoCapacity);
    return true;
}

namespace {
void decodeMotion(const uint8_t* raw, const uint8_t* gyro, MotionData& data) {
    data.ax = signedWord(raw) / kAccelLsbPerG;
    data.ay = signedWord(raw + 2) / kAccelLsbPerG;
    data.az = signedWord(raw + 4) / kAccelLsbPerG;
    data.gx = signedWord(gyro) / kGyroLsbPerDegreePerSecond;
    data.gy = signedWord(gyro + 2) / kGyroLsbPerDegreePerSecond;
    data.gz = signedWord(gyro + 4) / kGyroLsbPerDegreePerSecond;
    const float yzSquared = data.ay * data.ay + data.az * data.az;
    data.svm = sqrtf(data.ax * data.ax + yzSquared);
    data.accelPitchDegrees = atan2f(-data.ax, sqrtf(yzSquared)) * RAD_TO_DEG;
}
}

bool readMPU6050(MotionData& data) {
    uint8_t raw[14];
    if (!readRegisters(kAccelData, raw, sizeof(raw))) {
        return false;
    }
    decodeMotion(raw, raw + 8, data);
    return true;
}

bool startMpuFifo() {
    // Disable the FIFO before resetting. Only accel and all three gyro axes enter it.
    return writeRegister(kUserControl, 0x00) && writeRegister(kUserControl, 0x04) &&
           writeRegister(kFifoChannels, 0x78) && writeRegister(kUserControl, 0x40);
}

bool mpuFifoSamples(uint16_t& samples, bool& overflow) {
    uint8_t status;
    uint8_t count[2];
    if (!readRegisters(kInterruptStatus, &status, 1) ||
        !readRegisters(kFifoCount, count, sizeof(count))) {
        return false;
    }
    const uint16_t bytes = (static_cast<uint16_t>(count[0]) << 8) | count[1];
    overflow = (status & 0x10) != 0 || bytes >= fifoCapacity;
    samples = bytes / kFrameBytes;
    return true;
}

bool readMpuFifo(MotionData& data) {
    uint8_t frame[kFrameBytes];
    if (!readRegisters(kFifoData, frame, sizeof(frame))) {
        return false;
    }
    decodeMotion(frame, frame + 6, data);
    return true;
}
