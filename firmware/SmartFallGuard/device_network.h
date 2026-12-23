#pragma once

#include <Arduino.h>
#include <MqttClientSetup.h>
#include <WiFiClientSecureBearSSL.h>
#include "device_protocol.h"
#include "offline_queue.h"

// The ESP8266 synchronous TLS transport with an explicit I/O deadline.
// Connecting by DNS name is required so BearSSL verifies the certificate name.
class DeviceTransport : public espMqttClientInternals::Transport {
public:
    DeviceTransport();
    bool connect(const char* host, uint16_t port) override;
    bool connect(IPAddress, uint16_t) override { return false; }
    size_t write(const uint8_t* data, size_t size) override;
    int read(uint8_t* data, size_t size) override;
    void stop() override;
    bool connected() override { return client.connected(); }
    bool disconnected() override { return !client.connected(); }

    BearSSL::WiFiClientSecureCtx client;

private:
    IPAddress brokerAddress_;
    bool useFullRecordBuffer_ = false;
};

class DeviceMqtt : public MqttClientSetup<DeviceMqtt> {
public:
    DeviceMqtt() : MqttClientSetup(espMqttClientTypes::UseInternalTask::NO) {
        _transport = &transport;
    }
    DeviceTransport transport;
};

class DeviceNetwork {
public:
    using Cancel = bool (*)(const char*);
    using Find = bool (*)();

    DeviceNetwork(OfflineQueue& queue, FallDetector& detector, Cancel cancel, Find find);
    void begin();
    void recordSample(float svm);
    void poll(uint32_t now, bool mayReconnect, const MotionData* motion);
    bool storeEvent(const char* eventId, const FallEvent& event, uint32_t now);
    void logLatency(const char* point, const char* eventId, uint32_t markerMs, uint32_t now) const;

private:
    enum Topic { Status, Telemetry, Alert, Sync, EventAck, Commands, CommandAck, TopicCount };
    enum class Result { Applied, Busy, Expired, BadParams, Unsupported, NoMatch, Storage, BadTime, NoClock };
    struct Receipt {
        char id[37] = {};
        uint32_t cachedAt = 0;
        Result result = Result::Busy;
    };

    void onConnect();
    void onSubscribe(uint16_t packetId, const espMqttClientTypes::SubscribeReturncode* codes, size_t count);
    void onMessage(const espMqttClientTypes::MessageProperties& properties, const char* topic,
                   const uint8_t* data, size_t length, size_t index, size_t total);
    void sendTelemetry(const MotionData& motion);
    void deliverEvent(uint32_t now);
    void receiveCommand(JsonObjectConst command);
    Result applyCommand(const char* action, JsonObjectConst params);
    void sendReceipt(const char* id, Result result);

    OfflineQueue& queue_;
    FallDetector& detector_;
    Cancel cancel_;
    Find find_;
    DeviceMqtt mqtt_;
    BearSSL::X509List* ca_ = nullptr;
    bool enabled_ = false;
    bool wifiReady_ = false;
    bool subscribed_ = false;
    bool ntpStarted_ = false;
    uint16_t subscriptions_ = 0;
    uint32_t retryConnectAt_ = 0;
    uint32_t lastHeartbeat_ = 0;
    uint32_t lastTelemetry_ = 0;
    uint32_t telemetrySamples_ = 0;
    float telemetryMinG_ = 0;
    float telemetryMaxG_ = 0;
    uint32_t lastEventAttempt_ = 0;
    bool attemptedEvent_ = false;
    Receipt receipts_[16];

    char topics_[TopicCount][100]{};
    char online_[128]{};
    char will_[160]{};
    char bootId_[24]{};
    char liveEvent_[37]{};
    char inFlight_[37]{};
    char incoming_[513]{};
    size_t received_ = 0;
    int incomingTopic_ = -1;
};
