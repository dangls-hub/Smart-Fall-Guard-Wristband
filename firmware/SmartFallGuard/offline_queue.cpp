#include "offline_queue.h"

#include <LittleFS.h>
#include <stdlib.h>
#include <string.h>

namespace {
constexpr char kEventPrefix[] = "event-";
constexpr char kTemporary[] = "/pending.tmp";
constexpr char kSettings[] = "/thresholds.json";

void eventPath(uint32_t slot, char (&path)[24]) {
    snprintf(path, sizeof(path), "/event-%08lx.json", static_cast<unsigned long>(slot));
}

bool readFile(const char* path, char* payload, size_t capacity) {
    File file = LittleFS.open(path, "r");
    if (!file || file.size() == 0 || file.size() >= capacity) {
        return false;
    }
    const size_t expected = file.size();
    const size_t received = file.readBytes(payload, expected);
    payload[received] = '\0';
    return received == expected;
}

bool writeAtomic(const char* path, const char* payload) {
    const size_t size = strlen(payload);
    if (!size || size > OfflineQueue::maxPayload) {
        return false;
    }
    File file = LittleFS.open(kTemporary, "w");
    if (!file) {
        return false;
    }
    const bool written = file.write(reinterpret_cast<const uint8_t*>(payload), size) == size;
    file.flush();
    file.close();
    return written && LittleFS.rename(kTemporary, path);
}
}

bool OfflineQueue::begin() {
    ready_ = false;
    count_ = 0;
    lastSlot_ = 0;
    LittleFSConfig config;
    config.setAutoFormat(false);
    LittleFS.setConfig(config);
    if (!LittleFS.begin()) {
        return false;
    }

    Dir root = LittleFS.openDir("/");
    while (root.next()) {
        const String name = root.fileName();
        const char* path = name.c_str();
        if (*path == '/') {
            ++path;
        }
        if (strncmp(path, kEventPrefix, sizeof(kEventPrefix) - 1) != 0) {
            continue;
        }

        if (strlen(path) != 19 || strcmp(path + 14, ".json") != 0) {
            return false;
        }
        char* end;
        const unsigned long slot = strtoul(path + 6, &end, 16);
        if (end != path + 14 || slot == 0 || count_ == capacity) {
            return false;
        }

        size_t i = count_++;
        while (i > 0 && slots_[i - 1] > slot) {
            slots_[i] = slots_[i - 1];
            --i;
        }
        slots_[i] = slot;
    }
    if (count_) {
        lastSlot_ = slots_[count_ - 1];
    }
    ready_ = true;
    return true;
}

bool OfflineQueue::enqueue(const char* payload) {
    if (!ready_ || count_ == capacity || lastSlot_ == UINT32_MAX) {
        return false;
    }
    char path[24];
    eventPath(lastSlot_ + 1, path);
    if (LittleFS.exists(path) || !writeAtomic(path, payload)) {
        return false;
    }
    slots_[count_++] = ++lastSlot_;
    return true;
}

bool OfflineQueue::front(char* payload, size_t size) const {
    if (!ready_ || count_ == 0) {
        return false;
    }
    char path[24];
    eventPath(slots_[0], path);
    return readFile(path, payload, size);
}

bool OfflineQueue::removeFront() {
    if (!ready_ || count_ == 0) {
        return false;
    }
    char path[24];
    eventPath(slots_[0], path);
    if (!LittleFS.remove(path)) {
        return false;
    }
    --count_;
    memmove(slots_, slots_ + 1, count_ * sizeof(slots_[0]));
    return true;
}

bool OfflineQueue::loadSettings(char* payload, size_t size) const {
    return ready_ && readFile(kSettings, payload, size);
}

bool OfflineQueue::saveSettings(const char* payload) {
    return ready_ && writeAtomic(kSettings, payload);
}
