#pragma once

#include "Arduino.h"
#include <filesystem>
#include <fstream>
#include <utility>
#include <vector>

struct LittleFSConfig {
    bool autoFormat = true;
    void setAutoFormat(bool enable) { autoFormat = enable; }
};

class File {
public:
    File(std::filesystem::path path, bool writing) : path_(std::move(path)),
        stream_(path_, std::ios::binary | (writing ? std::ios::out : std::ios::in)) {}

    explicit operator bool() const { return stream_.is_open(); }
    size_t size() const { return std::filesystem::file_size(path_); }
    size_t readBytes(char* data, size_t size) { stream_.read(data, size); return stream_.gcount(); }
    size_t write(const uint8_t* data, size_t size) {
        stream_.write(reinterpret_cast<const char*>(data), size);
        return stream_ ? size : 0;
    }
    void flush() { stream_.flush(); }
    void close() { stream_.close(); }

private:
    std::filesystem::path path_;
    std::fstream stream_;
};

class Dir {
public:
    explicit Dir(const std::filesystem::path& folder) {
        for (const auto& entry : std::filesystem::directory_iterator(folder)) {
            if (entry.is_regular_file()) files_.push_back(entry.path().filename().string());
        }
    }
    bool next() {
        if (index_ >= files_.size()) return false;
        ++index_;
        return true;
    }
    String fileName() const { return files_.at(index_ - 1); }
private:
    std::vector<String> files_;
    size_t index_ = 0;
};

struct HostLittleFS {
    std::filesystem::path root;
    LittleFSConfig config;
    bool failRename = false;
    bool failRemove = false;

    void setConfig(const LittleFSConfig& value) { config = value; }
    bool begin() const { return std::filesystem::is_directory(root); }
    File open(const char* path, const char* mode) { return File(root / (path + 1), *mode == 'w'); }
    Dir openDir(const char*) const { return Dir(root); }
    bool exists(const char* path) const { return std::filesystem::exists(root / (path + 1)); }
    bool rename(const char* from, const char* to) const {
        if (failRename) return false;
        std::error_code error;
        std::filesystem::rename(root / (from + 1), root / (to + 1), error);
        return !error;
    }
    bool remove(const char* path) const {
        return !failRemove && std::filesystem::remove(root / (path + 1));
    }
};

extern HostLittleFS LittleFS;
