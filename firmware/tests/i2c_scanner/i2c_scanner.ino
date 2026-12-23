// SP1-HW-02: Wemos D1 mini I2C, LED, buzzer and cancel button check.
#include <Wire.h>

#if __has_include("board_pins.h")
#include "board_pins.h"
#else
#define FALLGUARD_I2C_SDA D2
#define FALLGUARD_I2C_SCL D1
#define FALLGUARD_BUZZER D5
#define FALLGUARD_CANCEL D6
#define FALLGUARD_LED D7
#define FALLGUARD_LED_ACTIVE_LOW false
#endif

enum class BuzzerMode { ActiveHigh, ActiveLow, Passive };
#ifndef FALLGUARD_BUZZER_MODE
#define FALLGUARD_BUZZER_MODE BuzzerMode::Passive
#endif

constexpr uint8_t kMpuAddress = 0x68;
constexpr uint8_t kWhoAmIRegister = 0x75;
constexpr uint8_t kMpu6050Id = 0x68;
constexpr uint8_t kMpu6515Id = 0x74;
constexpr uint8_t kCancelButton = FALLGUARD_CANCEL;
constexpr uint8_t kLed = FALLGUARD_LED;
constexpr uint8_t kLedOn = FALLGUARD_LED_ACTIVE_LOW ? LOW : HIGH;
constexpr uint8_t kLedOff = FALLGUARD_LED_ACTIVE_LOW ? HIGH : LOW;
constexpr uint8_t kBuzzer = FALLGUARD_BUZZER;
constexpr BuzzerMode kBuzzerMode = FALLGUARD_BUZZER_MODE;
constexpr uint8_t kBuzzerOn = kBuzzerMode == BuzzerMode::ActiveLow ? LOW : HIGH;
constexpr uint8_t kBuzzerOff = kBuzzerMode == BuzzerMode::ActiveLow ? HIGH : LOW;
constexpr uint32_t kScanIntervalMs = 3000;
constexpr uint32_t kDebounceMs = 30;

static_assert(FALLGUARD_I2C_SDA != FALLGUARD_I2C_SCL, "I2C pins must differ");
static_assert(FALLGUARD_I2C_SDA != kBuzzer && FALLGUARD_I2C_SDA != kCancelButton && FALLGUARD_I2C_SDA != kLed &&
              FALLGUARD_I2C_SCL != kBuzzer && FALLGUARD_I2C_SCL != kCancelButton && FALLGUARD_I2C_SCL != kLed,
              "I2C cannot share a pin with the buzzer, button or LED");
static_assert(kBuzzer != D0 || kBuzzerMode != BuzzerMode::Passive, "D0 requires an active buzzer");

uint32_t lastScanMs;
uint32_t buttonChangedMs;
uint32_t buzzerStartedMs;
uint16_t buzzerDurationMs;
bool lastButtonPressed;
bool stableButtonPressed;

void beep(uint16_t frequency, uint16_t durationMs) {
    if (kBuzzerMode == BuzzerMode::Passive) {
        tone(kBuzzer, frequency, durationMs);
    } else {
        buzzerStartedMs = millis();
        buzzerDurationMs = durationMs;
        digitalWrite(kBuzzer, kBuzzerOn);
    }
}

void updateBuzzer(uint32_t now) {
    if (buzzerDurationMs && now - buzzerStartedMs >= buzzerDurationMs) {
        digitalWrite(kBuzzer, kBuzzerOff);
        buzzerDurationMs = 0;
    }
}

void printHexByte(uint8_t value) {
    Serial.print(F("0x"));
    if (value < 16) {
        Serial.print('0');
    }
    Serial.print(value, HEX);
}

bool checkMpuIdentity() {
    Wire.beginTransmission(kMpuAddress);
    Wire.write(kWhoAmIRegister);
    if (Wire.endTransmission(false) != 0 || Wire.requestFrom(kMpuAddress, uint8_t{1}) != 1) {
        Serial.println(F("[FAIL] MPU6050 WHO_AM_I read failed"));
        return false;
    }

    const uint8_t identity = Wire.read();
    const bool matches = identity == kMpu6050Id || identity == kMpu6515Id;
    if (matches) {
        Serial.print(identity == kMpu6515Id ? F("[PASS] MPU6515 address=0x68 WHO_AM_I=")
                                          : F("[PASS] MPU6050 address=0x68 WHO_AM_I="));
    } else {
        Serial.print(F("[FAIL] Unexpected WHO_AM_I="));
    }
    printHexByte(identity);
    Serial.println();
    return matches;
}

void scanBus() {
    if (digitalRead(FALLGUARD_I2C_SDA) == LOW && digitalRead(FALLGUARD_I2C_SCL) == HIGH) {
        const uint8_t busStatus = Wire.status();
        Serial.printf("I2C bus clear status=%u\n", static_cast<unsigned>(busStatus));
    }
    bool expectedAddressFound = false;
    bool alternateAddressFound = false;
    Serial.println(F("Scanning I2C..."));

    for (uint8_t address = 0x08; address <= 0x77; ++address) {
        Wire.beginTransmission(address);
        if (Wire.endTransmission() == 0) {
            Serial.print(F("I2C device at "));
            printHexByte(address);
            Serial.println();
            expectedAddressFound |= address == kMpuAddress;
            alternateAddressFound |= address == 0x69;
        }
        yield();
    }

    if (expectedAddressFound) {
        digitalWrite(kLed, checkMpuIdentity() ? kLedOn : kLedOff);
    } else {
        digitalWrite(kLed, kLedOff);
        Serial.println(alternateAddressFound ? F("[FAIL] Found 0x69. Check AD0 connection to GND.")
                                             : F("[FAIL] MPU6050 missing at 0x68."));
    }
}

void setup() {
    Serial.begin(115200);
    pinMode(kCancelButton, INPUT_PULLUP);
    digitalWrite(kLed, kLedOff);
    pinMode(kLed, OUTPUT);
    digitalWrite(kBuzzer, kBuzzerOff);
    pinMode(kBuzzer, OUTPUT);
    Wire.begin(FALLGUARD_I2C_SDA, FALLGUARD_I2C_SCL);
    Wire.setClock(100000);

    Serial.println(F("Smart Fall-Guard / SP1-HW-02 / I2C and I/O"));
    Serial.printf("I2C SDA=GPIO%u SCL=GPIO%u cancel=GPIO%u\n",
                  FALLGUARD_I2C_SDA, FALLGUARD_I2C_SCL, kCancelButton);
    digitalWrite(kLed, kLedOn);
    beep(2000, 150);
    delay(150);
    updateBuzzer(millis());
    delay(50);
    digitalWrite(kLed, kLedOff);
    scanBus();
    lastScanMs = millis();
}

void loop() {
    const uint32_t now = millis();
    updateBuzzer(now);
    const bool pressed = digitalRead(kCancelButton) == LOW;
    if (pressed != lastButtonPressed) {
        lastButtonPressed = pressed;
        buttonChangedMs = now;
    }
    if (pressed != stableButtonPressed && now - buttonChangedMs >= kDebounceMs) {
        stableButtonPressed = pressed;
        if (pressed) {
            Serial.println(F("[PASS] Cancel button pressed"));
            beep(2500, 100);
        }
    }

    if (now - lastScanMs >= kScanIntervalMs) {
        scanBus();
        lastScanMs = millis();
    }
}
