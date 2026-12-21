#include "device_protocol.h"

#include <math.h>
#include <string.h>

namespace {
bool digit(char c) { return c >= '0' && c <= '9'; }
bool lowercase(char c) { return c >= 'a' && c <= 'z'; }
bool uppercase(char c) { return c >= 'A' && c <= 'Z'; }
bool leap(int y) { return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0); }

int number(const char* text, size_t size) {
    int value = 0;
    for (size_t i = 0; i < size; ++i) {
        if (!digit(text[i])) {
            return -1;
        }
        value = value * 10 + text[i] - '0';
    }
    return value;
}
}

bool validUuid(const char* text) {
    if (!text || strlen(text) != 36) {
        return false;
    }
    for (size_t i = 0; i < 36; ++i) {
        const char c = text[i];
        if (i == 8 || i == 13 || i == 18 || i == 23) {
            if (c != '-') {
                return false;
            }
        } else if (!digit(c) && !(c >= 'a' && c <= 'f') && !(c >= 'A' && c <= 'F')) {
            return false;
        }
    }
    return true;
}

bool validDeviceId(const char* text) {
    if (!text) {
        return false;
    }
    const size_t size = strlen(text);
    if (size < 1 || size > 64 || strcmp(text, "fallguard_backend") == 0) {
        return false;
    }
    for (; *text; ++text) {
        if (!digit(*text) && !lowercase(*text) && !uppercase(*text) && *text != '_' && *text != '-') {
            return false;
        }
    }
    return true;
}

bool parseUtc(const char* text, int64_t& epochSeconds) {
    if (!text) {
        return false;
    }
    const size_t count = strlen(text);
    if ((count != 20 && count != 24) || text[count - 1] != 'Z' ||
        text[4] != '-' || text[7] != '-' || text[10] != 'T' ||
        text[13] != ':' || text[16] != ':' ||
        (count == 24 && (text[19] != '.' || number(text + 20, 3) < 0))) {
        return false;
    }
    const int year = number(text, 4);
    const int month = number(text + 5, 2);
    const int day = number(text + 8, 2);
    const int hour = number(text + 11, 2);
    const int minute = number(text + 14, 2);
    const int second = number(text + 17, 2);
    if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 ||
        hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
        return false;
    }
    const int monthLengths[] = {31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    if (day > monthLengths[month - 1]) {
        return false;
    }
    int days = day - 1;
    for (int y = 1970; y < year; ++y) {
        days += leap(y) ? 366 : 365;
    }
    for (int m = 0; m < month - 1; ++m) {
        days += monthLengths[m];
    }
    epochSeconds = ((static_cast<int64_t>(days) * 24 + hour) * 60 + minute) * 60 + second;
    return true;
}

bool readThresholds(JsonObjectConst params, Thresholds& settings) {
    if (params.isNull() || params.size() == 0) {
        return false;
    }
    Thresholds updated = settings;
    for (JsonPairConst entry : params) {
        const char* key = entry.key().c_str();
        const JsonVariantConst value = entry.value();
        if (strcmp(key, "inactivity_ms") == 0) {
            if (!value.is<uint32_t>() || value.as<uint32_t>() < 1000 || value.as<uint32_t>() > 10000) {
                return false;
            }
            updated.inactivityMs = value.as<uint32_t>();
        } else {
            if (!value.is<float>() || !isfinite(value.as<float>())) {
                return false;
            }
            const float threshold = value.as<float>();
            if (strcmp(key, "free_fall_g") == 0 && threshold >= 0.1f && threshold <= 1.0f) {
                updated.freeFallG = threshold;
            } else if (strcmp(key, "impact_g") == 0 && threshold >= 1.5f && threshold <= 7.5f) {
                updated.impactG = threshold;
            } else if (strcmp(key, "posture_deg") == 0 && threshold >= 15.0f && threshold <= 90.0f) {
                updated.postureDegrees = threshold;
            } else {
                return false;
            }
        }
    }
    settings = updated;
    return true;
}

void writeThresholds(JsonDocument& data, const Thresholds& settings) {
    data["free_fall_g"] = settings.freeFallG;
    data["impact_g"] = settings.impactG;
    data["posture_deg"] = settings.postureDegrees;
    data["inactivity_ms"] = settings.inactivityMs;
}
