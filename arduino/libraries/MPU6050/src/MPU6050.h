// MPU-6050 accelerometer / gyroscope (I2C) with the I2Cdev-style MPU6050 API (ProtoSim IoT, MIT).
#pragma once
#include <Arduino.h>
#include <Wire.h>

#define MPU6050_ADDRESS_AD0_LOW  0x68
#define MPU6050_ADDRESS_AD0_HIGH 0x69
#define MPU6050_DEFAULT_ADDRESS  MPU6050_ADDRESS_AD0_LOW
#define MPU6050_ACCEL_FS_2  0
#define MPU6050_ACCEL_FS_4  1
#define MPU6050_ACCEL_FS_8  2
#define MPU6050_ACCEL_FS_16 3
#define MPU6050_GYRO_FS_250  0
#define MPU6050_GYRO_FS_500  1
#define MPU6050_GYRO_FS_1000 2
#define MPU6050_GYRO_FS_2000 3

class MPU6050 {
public:
  MPU6050(uint8_t address = MPU6050_DEFAULT_ADDRESS) : addr(address) {}
  void initialize();
  bool testConnection();
  uint8_t getDeviceID();
  void setSleepEnabled(bool on);
  void setFullScaleAccelRange(uint8_t r);
  void setFullScaleGyroRange(uint8_t r);
  void getMotion6(int16_t *ax, int16_t *ay, int16_t *az, int16_t *gx, int16_t *gy, int16_t *gz);
  void getAcceleration(int16_t *x, int16_t *y, int16_t *z);
  void getRotation(int16_t *x, int16_t *y, int16_t *z);
  int16_t getTemperature();      // raw; °C = raw / 340.0 + 36.53
private:
  void write8(uint8_t reg, uint8_t v);
  uint8_t read8(uint8_t reg);
  void readWords(uint8_t reg, int16_t *out, uint8_t n);
  uint8_t addr;
};
