// SP1-HW-02: 2.4 GHz Wi-Fi and reconnect check for Wemos D1 mini.
#include <ESP8266WiFi.h>

#if __has_include("wifi_secrets.h")
#include "wifi_secrets.h"
#else
constexpr char kWifiSsid[] = "";
constexpr char kWifiPassword[] = "";
#endif

#if __has_include("board_pins.h")
#include "board_pins.h"
#else
#define FALLGUARD_LED D7
#define FALLGUARD_LED_ACTIVE_LOW false
#endif

constexpr uint8_t kLed = FALLGUARD_LED;
constexpr uint8_t kLedOn = FALLGUARD_LED_ACTIVE_LOW ? LOW : HIGH;
constexpr uint8_t kLedOff = FALLGUARD_LED_ACTIVE_LOW ? HIGH : LOW;
constexpr uint32_t kStatusIntervalMs = 5000;
constexpr uint32_t kRetryIntervalMs = 20000;

uint32_t lastStatusMs;
uint32_t lastAttemptMs;
bool wasConnected;

void setup() {
    Serial.begin(115200);
    digitalWrite(kLed, kLedOff);
    pinMode(kLed, OUTPUT);
    Serial.println(F("Smart Fall-Guard / SP1-HW-02 / Wi-Fi"));

    if (kWifiSsid[0] == '\0') {
        Serial.println(F("[CONFIG] Add Wi-Fi credentials in wifi_secrets.h"));
        return;
    }

    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(kWifiSsid, kWifiPassword);
    lastAttemptMs = millis();
}

void loop() {
    if (kWifiSsid[0] == '\0') {
        delay(50);
        return;
    }

    const uint32_t now = millis();
    const bool connected = WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress();
    const bool stateChanged = connected != wasConnected;
    if (stateChanged || now - lastStatusMs >= kStatusIntervalMs) {
        lastStatusMs = now;
        if (connected) {
            Serial.print(stateChanged ? F("[PASS] Wi-Fi connected, IP=") : F("[OK] Wi-Fi, IP="));
            Serial.print(WiFi.localIP());
            Serial.print(F(", RSSI="));
            Serial.print(WiFi.RSSI());
            Serial.println(F(" dBm"));
        } else {
            Serial.println(stateChanged ? F("[INFO] Wi-Fi disconnected") : F("[WAIT] Connecting to Wi-Fi"));
        }
        digitalWrite(kLed, connected ? kLedOn : kLedOff);
        wasConnected = connected;
    }
    if (connected) {
        lastAttemptMs = now;
    } else if (now - lastAttemptMs >= kRetryIntervalMs) {
        lastAttemptMs = now;
        WiFi.reconnect();
    }
}
