#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace quantum {

using Bytes = std::vector<uint8_t>;
using Uuid = std::array<uint8_t, 16>;

std::array<uint8_t, 41> metadata(uint8_t controllerType);

struct Layer {
    Uuid route, user;
    uint32_t color;
    std::vector<uint16_t> diodes;
    uint32_t startedMs;
    uint16_t duration;
    uint16_t remainingSeconds(uint32_t nowMs) const;
};

struct Reply {
    Bytes bytes;
    bool changed = false;
    bool rejected = false;
    Bytes followupRoster{};
};

// One instance per advertised Quantum board. Caller serializes access and polls
// expire() before reading or writing, including while phones are disconnected.
class Controller {
  public:
    void setValidDiodes(std::vector<uint16_t> diodes);
    const std::vector<uint16_t>& validDiodes() const { return _valid; }
    const std::vector<Layer>& layers() const { return _layers; }
    bool wallLit() const { return _wallLit; }
    uint32_t wallColor() const { return _wallColor; }
    Reply write(const uint8_t* bytes, size_t size, uint32_t nowMs);
    Reply expire(uint32_t nowMs);
    Bytes roster(uint32_t nowMs) const;

  private:
    Reply activate(const uint8_t* bytes, size_t size, uint32_t nowMs);
    std::vector<uint16_t> _valid;
    std::vector<Layer> _layers;
    bool _wallLit = false;
    uint32_t _wallColor = 0;
    uint32_t _wallStartedMs = 0;
    uint16_t _wallDuration = 0;
};

}  // namespace quantum
