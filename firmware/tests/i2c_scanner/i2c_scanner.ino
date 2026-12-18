// SP1-HW-02: Wemos D1 mini I2C, LED, buzzer and cancel button check.
#include <Wire.h>

constexpr uint8_t kMpuAddress = 0x68;
constexpr uint8_t kWhoAmIRegister = 0x75;
constexpr uint8_t kCancelButton = D6;
constexpr uint8_t kLed = D7;
constexpr uint8_t kBuzzer = D5;
constexpr uint32_t kScanIntervalMs = 3000;
constexpr uint32_t kDebounceMs = 30;

uint32_t lastScanMs;
uint32_t buttonChangedMs;
bool lastButtonPressed;
bool stableButtonPressed;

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
    const bool matches = identity == kMpuAddress;
    Serial.print(matches ? F("[PASS] MPU6050 address=0x68 WHO_AM_I=")
                         : F("[FAIL] Unexpected WHO_AM_I="));
    printHexByte(identity);
    Serial.println();
    return matches;
}

void scanBus() {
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
        digitalWrite(kLed, checkMpuIdentity() ? HIGH : LOW);
    } else {
        digitalWrite(kLed, LOW);
        Serial.println(alternateAddressFound ? F("[FAIL] Found 0x69. Check AD0 connection to GND.")
                                             : F("[FAIL] MPU6050 missing at 0x68."));
    }
}

void setup() {
    Serial.begin(115200);
    pinMode(kCancelButton, INPUT_PULLUP);
    pinMode(kLed, OUTPUT);
    pinMode(kBuzzer, OUTPUT);
    digitalWrite(kBuzzer, LOW);
    Wire.begin(D2, D1);
    Wire.setClock(100000);

    Serial.println(F("Smart Fall-Guard / SP1-HW-02 / I2C and I/O"));
    digitalWrite(kLed, HIGH);
    tone(kBuzzer, 2000, 150);
    delay(200);
    digitalWrite(kLed, LOW);
    scanBus();
    lastScanMs = millis();
}

void loop() {
    const uint32_t now = millis();
    const bool pressed = digitalRead(kCancelButton) == LOW;
    if (pressed != lastButtonPressed) {
        lastButtonPressed = pressed;
        buttonChangedMs = now;
    }
    if (pressed != stableButtonPressed && now - buttonChangedMs >= kDebounceMs) {
        stableButtonPressed = pressed;
        if (pressed) {
            Serial.println(F("[PASS] Cancel button D6 pressed"));
            tone(kBuzzer, 2500, 100);
        }
    }

    if (now - lastScanMs >= kScanIntervalMs) {
        scanBus();
        lastScanMs = millis();
    }
}
