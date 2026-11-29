// MPU-6050 tilt sensor. Tilt it by changing Accel X / Y / Z in the sensor's Properties.
#include <MPU6050.h>

MPU6050 mpu;

void setup() {
  Serial.begin(9600);
  mpu.initialize();
  Serial.println(mpu.testConnection() ? "MPU6050 connected" : "MPU6050 not found");
}

void loop() {
  int16_t ax, ay, az, gx, gy, gz;
  mpu.getMotion6(&ax, &ay, &az, &gx, &gy, &gz);
  float x = ax / 16384.0, y = ay / 16384.0, z = az / 16384.0;   // ±2 g range
  float pitch = atan2(x, sqrt(y * y + z * z)) * 180 / PI;
  float roll = atan2(y, z) * 180 / PI;

  Serial.print("accel g: ");
  Serial.print(x); Serial.print(", ");
  Serial.print(y); Serial.print(", ");
  Serial.print(z);
  Serial.print("  pitch=");
  Serial.print(pitch, 1);
  Serial.print("  roll=");
  Serial.print(roll, 1);
  Serial.print("  gyroZ=");
  Serial.println(gz / 131.0, 1);
  delay(250);
}
