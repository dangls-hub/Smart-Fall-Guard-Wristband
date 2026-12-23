#pragma once

// Copy this file to device_config.h for the board. Keep the copy local.
constexpr char kWifiSsid[] = "";
constexpr char kWifiPassword[] = "";
constexpr char kDeviceId[] = "esp8266_tien_01";
constexpr char kMqttHost[] = "mqtt.fallguard.lan";
constexpr uint16_t kMqttPort = 8883;
constexpr char kMqttPassword[] = "";
constexpr char kMqttCa[] = R"PEM(
-----BEGIN CERTIFICATE-----
Replace with the project's development CA certificate.
-----END CERTIFICATE-----
)PEM";
