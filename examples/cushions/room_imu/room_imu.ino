// Seeed XIAO nRF52840 Sense, Seeed nRF52 Boards + Seeed Arduino LSM6DS3.
// USB CDC sends ax,ay,az (m/s² including gravity),gx,gy,gz (degrees/s).
#include <Adafruit_TinyUSB.h>
#include <LSM6DS3.h>
#include <Wire.h>

LSM6DS3 imu(I2C_MODE, 0x6a);

void setup() {
  Serial.begin(115200);
  imu.settings.accelRange = 4;
  imu.settings.gyroRange = 500;
  imu.settings.accelSampleRate = imu.settings.gyroSampleRate = 104;
  while (imu.begin() != IMU_SUCCESS) {
    if (Serial) Serial.println("# XIAO IMU unavailable");
    delay(1000);
  }
  Wire1.setClock(400000);
  // Latch each pair of bytes until both have been read in the burst.
  imu.writeRegister(LSM6DS3_ACC_GYRO_CTRL3_C,
                    LSM6DS3_ACC_GYRO_BDU_BLOCK_UPDATE | LSM6DS3_ACC_GYRO_IF_INC_ENABLED);
}

void loop() {
  if (!Serial) {
    delay(25);
    return;
  }
  delay(1);
  uint8_t ready = 0;
  if (imu.readRegister(&ready, LSM6DS3_ACC_GYRO_STATUS_REG) != IMU_SUCCESS ||
      (ready & 3) != 3) return;

  // The little-endian output registers hold gyro XYZ followed by accel XYZ.
  int16_t axes[6] = {};
  if (imu.readRegisterRegion(reinterpret_cast<uint8_t *>(axes),
                             LSM6DS3_ACC_GYRO_OUTX_L_G, sizeof axes) != IMU_SUCCESS) return;
  for (int i = 3; i < 6; ++i) {
    Serial.print(imu.calcAccel(axes[i]) * 9.80665f, 4);
    Serial.print(',');
  }
  for (int i = 0; i < 3; ++i) {
    if (i) Serial.print(',');
    Serial.print(imu.calcGyro(axes[i]), 3);
  }
  Serial.println();
}
