#include "device_protocol.h"
#include "LittleFS.h"
#include "offline_queue.h"

#include <cassert>
#include <cmath>
#include <cstring>
#include <iostream>

HostLittleFS LittleFS;

namespace {
MotionData movement(float ax, float ay, float az, float gx = 0) {
    return {ax, ay, az, gx, 0, 0, std::sqrt(ax * ax + ay * ay + az * az), 0};
}

struct Trace {
    FallDetector detector;
    uint32_t time = 0;
    void repeat(MotionData motion, unsigned count) {
        for (unsigned i = 0; i < count; ++i) {
            time += 20;
            detector.sample(time, motion);
        }
    }
    void calibrate() {
        repeat(movement(0, 0, 1, 2), 100);
        assert(detector.calibrated());
    }
    void fall() {
        repeat(movement(0, 0, 0.2f), 5);
        repeat(movement(0, 0, 3.4f), 1);
        repeat(movement(0, 1, 0), 180);
        assert(detector.state() == FallState::LocalAlarm);
    }
};

void checkDetector() {
    Trace quiet;
    quiet.calibrate();
    quiet.repeat(movement(0, 0, 3.4f), 1);
    quiet.repeat(movement(0, 0, 1), 200);
    assert(quiet.detector.state() == FallState::Idle);
    quiet.repeat(movement(0, 0, 0.2f), 1);
    quiet.time += 120;
    quiet.repeat(movement(0, 0, 3.4f), 1);
    assert(quiet.detector.state() == FallState::Idle);

    Trace canceled;
    canceled.calibrate();
    canceled.fall();
    FallEvent event{};
    assert(!canceled.detector.tick(canceled.time + 1000, true, event));
    assert(canceled.detector.state() == FallState::Idle);
    assert(!canceled.detector.tick(canceled.time + 16000, false, event));

    Trace confirmed;
    confirmed.time = UINT32_MAX - 3000;
    confirmed.calibrate();
    confirmed.fall();
    assert(!confirmed.detector.tick(confirmed.time, false, event));
    assert(!confirmed.detector.tick(confirmed.time + 10000, false, event));
    assert(confirmed.detector.tick(confirmed.time + 15000, false, event));
    assert(event.peakG >= 3.39f && event.peakG <= 3.41f);
    assert(event.confirmedMs == confirmed.time + 15000);
    assert(!confirmed.detector.tick(confirmed.time + 15001, false, event));
}

void checkProtocol() {
    assert(validUuid("84babe00-36ce-42dd-94a1-6bec017e2dc2"));
    assert(!validUuid("84babe00-36ce-42dd-94a1-6bec017e2dcx"));
    assert(validDeviceId("esp8266_tien_01"));
    assert(!validDeviceId("esp+/866"));
    assert(!validDeviceId("fallguard_backend"));

    int64_t seconds = -1;
    assert(parseUtc("1970-01-01T00:00:00.000Z", seconds) && seconds == 0);
    assert(parseUtc("2024-02-29T12:00:00Z", seconds) && seconds == 1709208000);
    assert(!parseUtc("2026-02-30T00:00:00Z", seconds));
    assert(!parseUtc("2026-01-01T00:00:00-07:00", seconds));

    Thresholds settings;
    JsonDocument parameters;
    deserializeJson(parameters, R"({"impact_g":3,"inactivity_ms":5000})");
    assert(readThresholds(parameters.as<JsonObjectConst>(), settings));
    assert(settings.impactG == 3 && settings.inactivityMs == 5000);
    deserializeJson(parameters, R"({"impact_g":4,"inactivity_ms":1})");
    assert(!readThresholds(parameters.as<JsonObjectConst>(), settings));
    assert(settings.impactG == 3);
    deserializeJson(parameters, R"({"impact_g":"3"})");
    assert(!readThresholds(parameters.as<JsonObjectConst>(), settings));
}

void checkQueue(const char* directory) {
    LittleFS.root = std::filesystem::path(directory) / "flash";
    OfflineQueue queue;
    assert(!queue.begin());
    assert(!LittleFS.config.autoFormat);
    assert(std::filesystem::create_directory(LittleFS.root));
    assert(queue.begin());
    assert(queue.enqueue(R"({"event_id":"first"})"));
    LittleFS.failRename = true;
    assert(!queue.enqueue(R"({"event_id":"uncommitted"})"));
    assert(queue.size() == 1);
    LittleFS.failRename = false;

    OfflineQueue recovered;
    assert(recovered.begin() && recovered.size() == 1);
    assert(recovered.enqueue(R"({"event_id":"second"})"));
    char payload[513];
    assert(recovered.front(payload, sizeof(payload)) && strstr(payload, "first"));
    LittleFS.failRemove = true;
    assert(!recovered.removeFront() && recovered.size() == 2);
    LittleFS.failRemove = false;
    assert(recovered.removeFront());
    assert(recovered.front(payload, sizeof(payload)) && strstr(payload, "second"));

    assert(recovered.saveSettings(R"({"impact_g":3})"));
    assert(recovered.saveSettings(R"({"impact_g":4})"));
    assert(recovered.loadSettings(payload, sizeof(payload)) && strstr(payload, "4"));
    for (size_t i = 1; i < OfflineQueue::capacity; ++i) {
        assert(recovered.enqueue("{}"));
    }
    assert(!recovered.enqueue("{}") && recovered.size() == OfflineQueue::capacity);
    assert(recovered.front(payload, sizeof(payload)) && strstr(payload, "second"));
}
}

int main(int argc, char** argv) {
    assert(argc == 2);
    checkDetector();
    checkProtocol();
    checkQueue(argv[1]);
    std::cout << "PASS: fall detection/cancel/rollover, protocol validation, queue restart/atomic write/capacity\n";
}
