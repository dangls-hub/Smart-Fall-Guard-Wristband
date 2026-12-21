#pragma once

#include <Arduino.h>

class OfflineQueue {
public:
    static constexpr size_t capacity = 32;
    static constexpr size_t maxPayload = 512;

    bool begin();
    size_t size() const { return count_; }
    bool enqueue(const char* payload);
    bool front(char* payload, size_t size) const;
    bool removeFront();

    bool loadSettings(char* payload, size_t size) const;
    bool saveSettings(const char* payload);

private:
    uint32_t slots_[capacity]{};
    size_t count_ = 0;
    uint32_t lastSlot_ = 0;
    bool ready_ = false;
};
