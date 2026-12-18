// SP2-HW-01: MPU6050 accelerometer and gyroscope acquisition.
#ifndef MPU6050_DRIVER_H
#define MPU6050_DRIVER_H

struct MotionData {
    float ax;
    float ay;
    float az;
    float gx;
    float gy;
    float gz;
    float svm;
    float accelPitchDegrees;
};

// Wire must already be initialized. Rev B uses AD0 low (0x68).
bool initMPU6050();
// Leaves data unchanged if a complete sample could not be read.
bool readMPU6050(MotionData& data);

#endif
