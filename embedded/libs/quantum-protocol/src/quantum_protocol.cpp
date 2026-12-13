#include "quantum_protocol.h"

#include <algorithm>
#include <utility>

namespace quantum {
namespace {
// Mirror packages/shared/quantum-ble-protocol/src/{constants,codec}.ts.
constexpr size_t MaxPlayers = 4;
constexpr size_t MaxDiodes = 92;
enum Command : uint8_t {
    Activate = 0x41,
    RemoveRoute = 0x42,
    RemoveUser = 0x43,
    Swipe = 0x44,
    Clear = 0x45,
    RequestRoster = 0x47,
    LightAll = 0x64
};
enum Error : uint8_t {
    Refused = 1,
    RouteTaken = 5,
    SpotTaken = 6,
    ColorTaken = 7,
    UserTaken = 8,
    BoardFull = 9,
    RoutesetterMode = 10,
    UnknownDiode = 11
};

Reply reject(uint8_t command, Error reason = Refused) {
    return {{1, static_cast<uint8_t>(command | 0x80), reason}, false, true};
}

uint16_t read16(const uint8_t* bytes) {
    return (bytes[0] << 8) | bytes[1];
}

uint32_t readColor(const uint8_t* bytes) {
    return (bytes[0] << 16) | read16(bytes + 1);
}

Uuid readId(const uint8_t* bytes) {
    Uuid id;
    std::copy_n(bytes, id.size(), id.begin());
    return id;
}

bool validCrc(const uint8_t* bytes, size_t size) {
    uint16_t crc = 0xffff;
    for (size_t index = 0; index < size - 2; ++index) {
        crc ^= bytes[index];
        for (int bit = 0; bit < 8; ++bit)
            crc = (crc >> 1) ^ ((crc & 1) ? 0xa001 : 0);
    }
    return crc == read16(bytes + size - 2);
}
}  // namespace

std::array<uint8_t, 41> metadata(uint8_t controllerType) {
    constexpr uint8_t columns[] = {15, 12, 8, 8, 15};
    std::array<uint8_t, 41> result{};
    result[34] = controllerType;
    if (controllerType < sizeof(columns)) {
        result[36] = columns[controllerType];
        result[38] = controllerType == 0 ? 15 : 12;
    }
    return result;
}

uint16_t Layer::remainingSeconds(uint32_t nowMs) const {
    // The fixture's default is untimed. Unsigned elapsed time tolerates millis() rollover.
    if (duration == 0xffff)
        return duration;
    const uint32_t elapsed = (nowMs - startedMs) / 1000;
    return elapsed < duration ? duration - elapsed : 0;
}

void Controller::setValidDiodes(std::vector<uint16_t> diodes) {
    std::sort(diodes.begin(), diodes.end());
    diodes.erase(std::unique(diodes.begin(), diodes.end()), diodes.end());
    _valid = std::move(diodes);
}

Bytes Controller::roster(uint32_t nowMs) const {
    Bytes result{1, RequestRoster, 0, 0};
    result.reserve(4 + 37 * _layers.size());
    for (const auto& layer : _layers) {
        // A state read can arrive between the expiry deadline and the next poll.
        const auto seconds = layer.remainingSeconds(nowMs);
        if (!seconds)
            continue;
        ++result[2];
        result.insert(result.end(), layer.route.begin(), layer.route.end());
        result.insert(result.end(), layer.user.begin(), layer.user.end());
        result.push_back(seconds >> 8);
        result.push_back(seconds & 0xff);
        result.push_back(layer.color >> 16);
        result.push_back((layer.color >> 8) & 0xff);
        result.push_back(layer.color & 0xff);
    }
    return result;
}

Reply Controller::expire(uint32_t nowMs) {
    if (_wallLit && _wallDuration && (nowMs - _wallStartedMs) / 1000 >= _wallDuration) {
        _wallLit = false;
        return {{1, Clear, 0, 1, 0, 0}, true};
    }
    const auto expired = std::remove_if(_layers.begin(), _layers.end(),
                                        [nowMs](const Layer& layer) { return layer.remainingSeconds(nowMs) == 0; });
    if (expired == _layers.end())
        return {};
    _layers.erase(expired, _layers.end());
    return {roster(nowMs), true};
}

Reply Controller::activate(const uint8_t* bytes, size_t size, uint32_t nowMs) {
    const auto command = bytes[1];
    if (size < 45 || size != 43u + bytes[40] || bytes[40] % 2 != 0)
        return reject(command);
    const auto duration = read16(bytes + 37);
    if (!duration || (duration != 0xffff && !(bytes[39] & 0x80)))
        return reject(command);
    Layer candidate{readId(bytes + 2), readId(bytes + 18), readColor(bytes + 34), {}, nowMs, duration};
    if (candidate.user == Uuid{})
        return reject(command);
    if (_wallLit)
        return reject(command, RoutesetterMode);
    for (const auto& layer : _layers) {
        if (layer.user == candidate.user)
            return reject(command, UserTaken);
        if (layer.route == candidate.route)
            return reject(command, RouteTaken);
        if (layer.color == candidate.color)
            return reject(command, ColorTaken);
    }
    if (_layers.size() == MaxPlayers)
        return reject(command, BoardFull);

    candidate.diodes.reserve(bytes[40] / 2);
    for (size_t offset = 41; offset < size - 2; offset += 2) {
        const auto diode = read16(bytes + offset);
        if (!std::binary_search(_valid.begin(), _valid.end(), diode))
            return reject(command, UnknownDiode);
        for (const auto& layer : _layers)
            if (std::find(layer.diodes.begin(), layer.diodes.end(), diode) != layer.diodes.end())
                return reject(command, SpotTaken);
        if (std::find(candidate.diodes.begin(), candidate.diodes.end(), diode) != candidate.diodes.end())
            return reject(command);
        candidate.diodes.push_back(diode);
    }
    _layers.push_back(std::move(candidate));
    auto reply = roster(nowMs);
    reply[1] = command;
    return {std::move(reply), true};
}

Reply Controller::write(const uint8_t* bytes, size_t size, uint32_t nowMs) {
    if (!bytes || size < 2)
        return reject(0);
    const auto command = bytes[1];
    if (size < 4 || size > 43 + 2 * MaxDiodes || bytes[0] != 1 || !validCrc(bytes, size))
        return reject(command);
    switch (command) {
        case RequestRoster:
            if (size == 5 && bytes[2] == 0)
                return {roster(nowMs)};
            break;
        case Swipe:
        case Activate:
            return activate(bytes, size, nowMs);
        case RemoveRoute:
        case RemoveUser: {
            if (size != 20)
                break;
            const auto target = readId(bytes + 2);
            for (auto layer = _layers.begin(); layer != _layers.end(); ++layer) {
                if ((command == RemoveUser ? layer->user : layer->route) != target)
                    continue;
                Bytes removed{1, RemoveUser};
                removed.insert(removed.end(), layer->user.begin(), layer->user.end());
                removed.resize(21);
                _layers.erase(layer);
                return {std::move(removed), true, false, roster(nowMs)};
            }
            return {roster(nowMs)};
        }
        case Clear: {
            constexpr uint8_t payload[] = {0, 1, 0, 0};
            if (size != 8 || !std::equal(payload, payload + 4, bytes + 2))
                break;
            _layers.clear();
            _wallLit = false;
            return {{1, Clear, 0, 1, 0, 0}, true};
        }
        case LightAll:
            if (size != 9)
                break;
            if (!_layers.empty())
                return reject(command, SpotTaken);
            _wallLit = true;
            _wallStartedMs = nowMs;
            _wallDuration = read16(bytes + 5);
            _wallColor = readColor(bytes + 2);
            return {{1, LightAll, static_cast<uint8_t>(_wallColor == 0xffffff ? 0xff : 0)}, true};
    }
    return reject(command);
}

}  // namespace quantum
