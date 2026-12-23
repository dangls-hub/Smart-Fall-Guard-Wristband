#include "device_network.h"

#include <ESP8266WiFi.h>
#include <new>
#include <sys/time.h>
#include <time.h>

#if __has_include("device_config.h")
#include "device_config.h"
#else
constexpr char kWifiSsid[] = "";
constexpr char kWifiPassword[] = "";
constexpr char kDeviceId[] = "esp8266_tien_01";
constexpr char kMqttHost[] = "";
constexpr uint16_t kMqttPort = 8883;
constexpr char kMqttPassword[] = "";
constexpr char kMqttCa[] = "";
#endif

namespace {
constexpr time_t kValidClock = 1704067200;
constexpr uint32_t kConnectionRetryMs = 10000;
constexpr uint32_t kAckRetryMs = 4000;
constexpr uint32_t kReceiptLifetimeMs = 120000;

bool elapsed(uint32_t now, uint32_t since, uint32_t period) {
    return now - since >= period;
}

bool isString(const char* value, const char* expected) {
    return value && strcmp(value, expected) == 0;
}
}

DeviceTransport::DeviceTransport() {
    client.setSSLVersion(BR_TLS12, BR_TLS12);
    client.setTimeout(1100);
}

bool DeviceTransport::connect(const char* host, uint16_t port) {
    IPAddress address;
    // Resolve with a short deadline before entering the TLS connection.
    if (!WiFi.hostByName(host, address, 400)) {
        Serial.println(F("[MQTT] Broker DNS lookup failed"));
        return false;
    }
    if (address != brokerAddress_) {
        brokerAddress_ = address;
        useFullRecordBuffer_ = false;
    }
    // Negotiate smaller TLS 1.2 records to leave heap for MQTT packet buffers.
    const bool requestSmallRecords = !useFullRecordBuffer_;
    client.setBufferSizes(requestSmallRecords ? 4096 : 16384, 512);
    client.setTimeout(1100);
    if (!client.connect(host, port)) {
        char error[96]{};
        const int tlsError = client.getLastSSLError(error, sizeof(error));
        Serial.printf("[MQTT] TLS connect failed: %s\n", error);
        if (tlsError == BR_ERR_TOO_LARGE || tlsError == BR_ERR_BAD_FRAGLEN) {
            useFullRecordBuffer_ = true;
        }
        return false;
    }
    if (requestSmallRecords && !client.getMFLNStatus()) {
        Serial.println(F("[MQTT] TLS record limit not negotiated; retrying with full receive buffer"));
        client.stop(0);
        useFullRecordBuffer_ = true;
        return false;
    }
    client.setTimeout(400);
    client.setNoDelay(true);
    return true;
}

size_t DeviceTransport::write(const uint8_t* data, size_t size) {
    return client.write(data, size);
}

int DeviceTransport::read(uint8_t* data, size_t size) {
    return client.available() > 0 ? client.read(data, size) : 0;
}

void DeviceTransport::stop() {
    client.stop(0);
}

DeviceNetwork::DeviceNetwork(OfflineQueue& queue, FallDetector& detector, Cancel cancel, Find find)
    : queue_(queue), detector_(detector), cancel_(cancel), find_(find) {}

void DeviceNetwork::begin() {
    snprintf(bootId_, sizeof(bootId_), "%06lx-%08lx", static_cast<unsigned long>(ESP.getChipId()),
             static_cast<unsigned long>(ESP.random()));
    if (!kWifiSsid[0]) {
        Serial.println(F("[Wi-Fi] Local mode; configure Wi-Fi in device_config.h"));
        return;
    }
    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(kWifiSsid, kWifiPassword);

    IPAddress numeric;
    if (!kMqttHost[0] || !kMqttPassword[0] || !kMqttCa[0] ||
        !validDeviceId(kDeviceId) || numeric.fromString(kMqttHost)) {
        Serial.println(F("[MQTT] Wi-Fi only; configure broker DNS name and CA in device_config.h"));
        return;
    }

    ca_ = new (std::nothrow) BearSSL::X509List(kMqttCa);
    if (!ca_ || ca_->getCount() == 0) {
        Serial.println(F("[MQTT] Invalid broker CA"));
        return;
    }
    mqtt_.transport.client.setTrustAnchors(ca_);
    const char* suffixes[] = {"status", "telemetry", "alert", "sync", "event_ack", "commands", "command_ack"};
    for (size_t i = 0; i < TopicCount; ++i) {
        snprintf(topics_[i], sizeof(topics_[i]), "fallguard/v1/devices/%s/%s", kDeviceId, suffixes[i]);
    }
    snprintf(online_, sizeof(online_), "{\"device_id\":\"%s\",\"status\":\"ONLINE\"}", kDeviceId);
    snprintf(will_, sizeof(will_),
             "{\"device_id\":\"%s\",\"status\":\"OFFLINE\",\"reason\":\"UNEXPECTED_DISCONNECT\"}", kDeviceId);

    mqtt_.setServer(kMqttHost, kMqttPort).setClientId(kDeviceId).setCredentials(kDeviceId, kMqttPassword)
        .setKeepAlive(10).setCleanSession(true).setWill(topics_[Status], 1, true, will_);
    mqtt_.onConnect([this](bool) { onConnect(); });
    mqtt_.onSubscribe([this](uint16_t id, const espMqttClientTypes::SubscribeReturncode* codes, size_t count) {
        onSubscribe(id, codes, count);
    });
    mqtt_.onDisconnect([this](espMqttClientTypes::DisconnectReason reason) {
        subscribed_ = false;
        liveEvent_[0] = '\0';
        inFlight_[0] = '\0';
        Serial.printf("[MQTT] Disconnected (%u)\n", static_cast<unsigned>(reason));
    });
    mqtt_.onMessage([this](const espMqttClientTypes::MessageProperties& properties, const char* topic,
                           const uint8_t* data, size_t length, size_t index, size_t total) {
        onMessage(properties, topic, data, length, index, total);
    });

    retryConnectAt_ = millis() - kConnectionRetryMs;
    enabled_ = true;
}

void DeviceNetwork::onConnect() {
    subscriptions_ = mqtt_.subscribe(topics_[EventAck], 1, topics_[Commands], 1);
    subscribed_ = false;
    attemptedEvent_ = false;
    if (!subscriptions_) {
        Serial.printf("[MQTT] Could not queue subscriptions; free heap=%lu bytes\n",
                      static_cast<unsigned long>(ESP.getFreeHeap()));
        mqtt_.disconnect(true);
    }
}

void DeviceNetwork::onSubscribe(uint16_t packetId, const espMqttClientTypes::SubscribeReturncode* codes, size_t count) {
    if (packetId != subscriptions_) {
        return;
    }
    const auto qos1 = espMqttClientTypes::SubscribeReturncode::QOS1;
    if (count != 2 || codes[0] != qos1 || codes[1] != qos1) {
        Serial.println(F("[MQTT] Required subscriptions were refused"));
        mqtt_.disconnect(true);
        return;
    }
    subscribed_ = true;
    lastHeartbeat_ = millis() - 5000;
    lastTelemetry_ = millis();
    telemetrySamples_ = 0;
    Serial.println(F("[MQTT] Ready"));
}

void DeviceNetwork::recordSample(float svm) {
    if (!subscribed_) {
        return;
    }
    telemetryMinG_ = telemetrySamples_ ? min(telemetryMinG_, svm) : svm;
    telemetryMaxG_ = telemetrySamples_ ? max(telemetryMaxG_, svm) : svm;
    ++telemetrySamples_;
}

void DeviceNetwork::poll(uint32_t now, bool mayReconnect, const MotionData* motion) {
    if (!kWifiSsid[0]) {
        return;
    }
    const bool wifiReady = WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress();
    if (wifiReady != wifiReady_) {
        wifiReady_ = wifiReady;
        if (wifiReady) {
            Serial.print(F("[Wi-Fi] Connected, IP="));
            Serial.println(WiFi.localIP());
        } else {
            Serial.println(F("[Wi-Fi] Disconnected"));
        }
    }
    if (!enabled_) {
        return;
    }
    if (!wifiReady) {
        subscribed_ = false;
        liveEvent_[0] = '\0';
        if (!mqtt_.disconnected()) {
            mqtt_.disconnect(true);
            mqtt_.loop();
        }
        return;
    }
    if (!ntpStarted_) {
        configTime(0, 0, "pool.ntp.org", "time.google.com");
        ntpStarted_ = true;
    }
    if (mqtt_.disconnected()) {
        if (mayReconnect && time(nullptr) >= kValidClock && elapsed(now, retryConnectAt_, kConnectionRetryMs)) {
            retryConnectAt_ = now;
            mqtt_.connect();
        }
        return;
    }

    if (!mqtt_.connected() && !mayReconnect) {
        return;
    }
    mqtt_.loop();
    if (!subscribed_ || mqtt_.queueSize() >= 6) {
        return;
    }
    if (elapsed(now, lastHeartbeat_, 5000)) {
        lastHeartbeat_ = now;
        mqtt_.publish(topics_[Status], 1, true, online_);
    }
    if (motion && telemetrySamples_ && elapsed(now, lastTelemetry_, 2000)) {
        lastTelemetry_ = now;
        sendTelemetry(*motion);
    }
    deliverEvent(now);
}

void DeviceNetwork::sendTelemetry(const MotionData& motion) {
    JsonDocument data;
    data["device_id"] = kDeviceId;
    data["ax"] = motion.ax;
    data["ay"] = motion.ay;
    data["az"] = motion.az;
    data["svm"] = motion.svm;
    data["pitch"] = motion.accelPitchDegrees;
    data["svm_min"] = telemetryMinG_;
    data["svm_max"] = telemetryMaxG_;
    data["sample_count"] = telemetrySamples_;
    data["impact_g"] = detector_.thresholds().impactG;
    char payload[320];
    if (measureJson(data) < sizeof(payload)) {
        serializeJson(data, payload);
        if (mqtt_.publish(topics_[Telemetry], 0, false, payload)) {
            telemetrySamples_ = 0;
        }
    }
}

bool DeviceNetwork::storeEvent(const char* eventId, const FallEvent& event, uint32_t now) {
    const bool live = subscribed_ && queue_.size() == 0;
    JsonDocument data;
    data["device_id"] = kDeviceId;
    data["event_id"] = eventId;
    data["event"] = "FALL_CONFIRMED";
    data["source"] = "hardware";
    data["boot_id"] = bootId_;
    data["uptime_ms"] = event.impactMs;
    data["svm_peak"] = event.peakG;
    data["pitch"] = event.pitchDegrees;
    data["occurred_at"] = nullptr;
    time_t current = time(nullptr);
    if (current >= kValidClock) {
        current -= (now - event.impactMs) / 1000;
        struct tm utc;
        char timestamp[24];
        if (gmtime_r(&current, &utc) && strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", &utc)) {
            data["occurred_at"].set(String(timestamp));
        }
    }

    char payload[OfflineQueue::maxPayload + 1];
    if (measureJson(data) >= sizeof(payload)) {
        return false;
    }
    serializeJson(data, payload);
    if (!queue_.enqueue(payload)) {
        return false;
    }
    if (live) {
        strcpy(liveEvent_, eventId);
    }
    return true;
}

void DeviceNetwork::logLatency(const char* point, const char* eventId, uint32_t markerMs, uint32_t now) const {
    struct timeval wall{};
    gettimeofday(&wall, nullptr);
    JsonDocument data;
    data["src"] = "device";
    data["source"] = "hardware";
    data["point"] = point;
    data["event_id"] = eventId;
    data["device_id"] = kDeviceId;
    data["boot_id"] = bootId_;
    data["mono_ms"] = markerMs;
    if (wall.tv_sec >= kValidClock) {
        data["t_ms"] = static_cast<int64_t>(wall.tv_sec) * 1000 + wall.tv_usec / 1000 - (now - markerMs);
    }
    serializeJson(data, Serial);
    Serial.println();
}

void DeviceNetwork::deliverEvent(uint32_t now) {
    if (!queue_.size() || (attemptedEvent_ && !elapsed(now, lastEventAttempt_, kAckRetryMs))) {
        return;
    }
    attemptedEvent_ = true;
    lastEventAttempt_ = now;
    char payload[OfflineQueue::maxPayload + 1];
    JsonDocument data;
    if (!queue_.front(payload, sizeof(payload)) || deserializeJson(data, static_cast<const char*>(payload))) {
        Serial.println(F("[QUEUE] Unable to read oldest event; retained for recovery"));
        return;
    }
    const char* id = data["event_id"] | "";
    if (!validUuid(id)) {
        Serial.println(F("[QUEUE] Oldest event has invalid ID; retained for recovery"));
        return;
    }
    const Topic topic = strcmp(liveEvent_, id) == 0 ? Alert : Sync;
    if (mqtt_.publish(topics_[topic], 1, false, payload)) {
        strcpy(inFlight_, id);
        liveEvent_[0] = '\0';
    }
}

void DeviceNetwork::onMessage(const espMqttClientTypes::MessageProperties& properties, const char* topic,
                              const uint8_t* data, size_t length, size_t index, size_t total) {
    if (index == 0) {
        received_ = 0;
        incomingTopic_ = -1;
        if (properties.retain || total == 0 || total >= sizeof(incoming_)) {
            return;
        }
        if (strcmp(topic, topics_[EventAck]) == 0) {
            incomingTopic_ = EventAck;
        } else if (strcmp(topic, topics_[Commands]) == 0) {
            incomingTopic_ = Commands;
        }
    }
    if (incomingTopic_ < 0 || index != received_ || index + length > total || total >= sizeof(incoming_)) {
        incomingTopic_ = -1;
        return;
    }
    memcpy(incoming_ + index, data, length);
    received_ += length;
    if (received_ != total) {
        return;
    }

    JsonDocument message;
    if (deserializeJson(message, incoming_, received_) || !message.is<JsonObject>()) {
        return;
    }
    if (incomingTopic_ == EventAck) {
        const char* id = message["event_id"] | "";
        if (inFlight_[0] && strcmp(inFlight_, id) == 0 && isString(message["status"], "STORED")) {
            if (queue_.removeFront()) {
                Serial.printf("[QUEUE] STORED %s\n", inFlight_);
                inFlight_[0] = '\0';
                attemptedEvent_ = false;
            } else {
                Serial.println(F("[QUEUE] Cannot remove stored event; retrying with same ID"));
            }
        }
    } else {
        receiveCommand(message.as<JsonObjectConst>());
    }
    incomingTopic_ = -1;
}

void DeviceNetwork::receiveCommand(JsonObjectConst command) {
    const char* id = command["command_id"] | "";
    if (!validUuid(id) || !isString(command["device_id"], kDeviceId)) {
        return;
    }
    const uint32_t now = millis();
    Receipt* free = nullptr;
    for (Receipt& receipt : receipts_) {
        if (!receipt.id[0] || elapsed(now, receipt.cachedAt, kReceiptLifetimeMs)) {
            if (!free) {
                free = &receipt;
            }
        } else if (strcmp(receipt.id, id) == 0) {
            sendReceipt(id, receipt.result);
            return;
        }
    }

    if (!free) {
        sendReceipt(id, Result::Busy);
        return;
    }
    const time_t clock = time(nullptr);
    int64_t issued;
    int64_t expires;
    Result result = Result::BadTime;
    if (clock < kValidClock) {
        result = Result::NoClock;
    } else if (parseUtc(command["issued_at"], issued) && parseUtc(command["expires_at"], expires) &&
               expires > issued && expires - issued <= 60 && issued <= static_cast<int64_t>(clock) + 5) {
        result = clock >= expires ? Result::Expired :
            applyCommand(command["action"] | "", command["params"].as<JsonObjectConst>());
    }
    strcpy(free->id, id);
    free->cachedAt = now;
    free->result = result;
    sendReceipt(id, result);
}

DeviceNetwork::Result DeviceNetwork::applyCommand(const char* action, JsonObjectConst params) {
    if (params.isNull()) {
        return Result::BadParams;
    }
    if (isString(action, "CANCEL_ALARM")) {
        const char* eventId = params["event_id"];
        if (params.size() && (params.size() != 1 || !validUuid(eventId))) {
            return Result::BadParams;
        }
        return cancel_(eventId) ? Result::Applied : Result::NoMatch;
    }
    if (isString(action, "FIND_DEVICE")) {
        if (params.size()) {
            return Result::BadParams;
        }
        return find_() ? Result::Applied : Result::Busy;
    }
    if (isString(action, "CONFIG_THRESHOLD")) {
        Thresholds settings = detector_.thresholds();
        if (!readThresholds(params, settings)) {
            return Result::BadParams;
        }
        JsonDocument data;
        writeThresholds(data, settings);
        char payload[180];
        if (measureJson(data) >= sizeof(payload)) {
            return Result::Storage;
        }
        serializeJson(data, payload);
        if (!queue_.saveSettings(payload)) {
            return Result::Storage;
        }
        detector_.setThresholds(settings);
        return Result::Applied;
    }
    return Result::Unsupported;
}

void DeviceNetwork::sendReceipt(const char* id, Result result) {
    if (mqtt_.queueSize() >= 12) {
        Serial.println(F("[MQTT] Receipt deferred until command retry"));
        return;
    }
    JsonDocument receipt;
    receipt["command_id"] = id;
    receipt["device_id"] = kDeviceId;
    receipt["status"] = result == Result::Applied ? "APPLIED" : "REJECTED";
    switch (result) {
    case Result::Busy: receipt["reason"] = "BUSY"; break;
    case Result::Expired: receipt["reason"] = "EXPIRED"; break;
    case Result::BadParams: receipt["reason"] = "INVALID_PARAMS"; break;
    case Result::Unsupported: receipt["reason"] = "UNSUPPORTED"; break;
    case Result::NoMatch: receipt["reason"] = "EVENT_MISMATCH"; break;
    case Result::Storage: receipt["reason"] = "STORAGE_ERROR"; break;
    case Result::BadTime: receipt["reason"] = "INVALID_TIME"; break;
    case Result::NoClock: receipt["reason"] = "CLOCK_UNSYNCED"; break;
    case Result::Applied: break;
    }
    char payload[240];
    if (measureJson(receipt) < sizeof(payload)) {
        serializeJson(receipt, payload);
        mqtt_.publish(topics_[CommandAck], 1, false, payload);
    }
}
