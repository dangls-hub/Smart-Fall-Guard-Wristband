#pragma once

#include <stdint.h>
#include <ArduinoJson.h>
#include "fall_detection.h"

bool validUuid(const char* text);
bool validDeviceId(const char* text);
bool parseUtc(const char* text, int64_t& epochSeconds);
bool readThresholds(JsonObjectConst params, Thresholds& settings);
void writeThresholds(JsonDocument& data, const Thresholds& settings);
