#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <NimBLEDevice.h>
#include <esp_mac.h>
#ifdef USING_NIMBLE_ARDUINO_HEADERS
#include "nimble/porting/nimble/include/nimble/nimble_port.h"
#else
#include "nimble/nimble_port.h"
#endif

#include <array>
#include <atomic>
#include <aurora_protocol.h>
#include <cstring>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <mbedtls/sha256.h>
#include <moonboard_protocol.h>
#include <quantum_protocol.h>
#include <string>
#include <utility>
#include <vector>

namespace gym_fixture {

struct CompletedUpdate {
    size_t boardIndex = 0;
    uint64_t sequence = 0;
    std::vector<LedCommand> commands;
    std::vector<uint32_t> layerColors;
    std::vector<std::vector<uint16_t>> layerDiodes;
    int angle = 0;
    uint16_t connectionHandle = BLE_HS_CONN_HANDLE_NONE;
    uint64_t connectionGeneration = 0;
};

struct QaConnectionIdentity {
    uint16_t handle = BLE_HS_CONN_HANDLE_NONE;
    uint64_t generation = 0;
};

struct QaAuthDropResult {
    bool attempted = false;
    bool completed = false;
    int gapReturnCode = 0;
};

struct QaBoardSnapshot {
    String uuid;
    std::vector<uint16_t> handles;
    std::vector<QaConnectionIdentity> activeConnections;
    unsigned writes = 0, updates = 0, rejected = 0;
    // True when another phone connecting to this board drops the earlier one.
    bool lastConnectionWins = false;
    CompletedUpdate latest;
};

struct QaSnapshot {
    String runId;
    bool ready = false;
    unsigned long leaseRemainingMs = 0;
    std::vector<QaBoardSnapshot> boards;
};

// NUS and Quantum share one GATT database. Only the local address
// selected by the controller routes a connection; the phone address never does.
class FixtureBle : private NimBLEServerCallbacks, private NimBLECharacteristicCallbacks {
  public:
    FixtureBle() = default;
    FixtureBle(const FixtureBle&) = delete;
    FixtureBle& operator=(const FixtureBle&) = delete;

    bool begin(JsonVariantConst manifest, String& error, const std::vector<std::vector<uint16_t>>& diodesByBoard = {}) {
        std::array<Board, MAX_BOARDS> proposed{};
        const JsonArrayConst boards = manifest["boards"].as<JsonArrayConst>();
        const String gymUuid = manifest["gymUuid"].as<String>();
        if (gymUuid.length() == 0 || boards.size() < 1 || boards.size() > MAX_BOARDS)
            return fail(error, "Invalid BLE gym manifest");
        uint8_t deviceMac[6];
        if (esp_read_mac(deviceMac, ESP_MAC_BT) != ESP_OK)
            return fail(error, "Cannot read the device Bluetooth identity");
        for (size_t index = 0; index < boards.size(); ++index) {
            JsonVariantConst source = boards[index];
            Board& board = proposed[index];
            board.uuid = source["uuid"].as<String>();
            board.serial = source["serialNumber"].as<String>();
            board.family = source["boardType"].as<String>();
            board.name = source["advertisedName"].as<String>();
            board.angle = source["angle"].as<int>();
            board.rows = source["layoutId"].as<int>() == 6 || source["layoutId"].as<int>() == 7 ? 12 : 18;
            const bool moonboard = board.family == "moonboard";
            const bool isQuantum = board.family == "quantum";
            String expected;
            if (isQuantum)
                expected = String("QB_") + board.serial;
            else if (moonboard)
                expected = String("MoonBoard A#") + board.serial;
            else if (board.family == "kilter" || board.family == "tension")
                expected = String(board.family == "kilter" ? "Kilter" : "Tension") + " Board#" + board.serial + "@3";
            else
                return fail(error, "Unsupported BLE board family");
            if (board.uuid.length() == 0 || board.serial.length() < 4 || board.serial.length() > 32 ||
                board.name != expected || board.name.length() > 29 || board.angle < 0 || board.angle > 90)
                return fail(error, "Unsupported BLE board identity");
            for (char character : board.serial) {
                if (!((character >= 'A' && character <= 'Z') || (character >= '0' && character <= '9') ||
                      character == ':' || character == '-'))
                    return fail(error, "Invalid BLE board serial");
            }
            if (isQuantum) {
                if (board.serial.length() != 12 || strspn(board.serial.c_str(), "0123456789ABCDEF") != 12 ||
                    index >= diodesByBoard.size() || diodesByBoard[index].empty() ||
                    diodesByBoard[index].size() > MAX_COMMANDS)
                    return fail(error, "Invalid Quantum serial or diode geometry");
                const int layout = source["layoutId"].as<int>();
                const int size = source["sizeId"].as<int>();
                if (layout == 9101 && size == 9201)
                    board.model = 0;
                else if (layout == 9101 && size == 9202)
                    board.model = 4;
                else if (layout == 9101 && size == 9203)
                    board.model = 1;
                else if (layout == 9104 && size == 9204)
                    board.model = 2;
                else
                    return fail(error, "Unsupported Quantum model");
#ifdef GYM_FIXTURE_QUANTUM_QBB
                board.name = String("QBB_") + board.serial;
#endif
            }
            std::string identity(reinterpret_cast<const char*>(deviceMac), sizeof(deviceMac));
            identity += "|";
            identity += gymUuid.c_str();
            identity += "|";
            identity += board.uuid.c_str();
            identity += "|";
            identity += board.serial.c_str();
#ifdef GYM_FIXTURE_QUANTUM_QBB
            // Switching the Quantum write property requires a fresh central-side
            // GATT cache. Keep the standard and legacy fixture addresses stable.
            if (isQuantum)
                identity += "|qbb";
#endif
            uint8_t digest[32];
            if (mbedtls_sha256(reinterpret_cast<const uint8_t*>(identity.data()), identity.size(), digest, 0) != 0)
                return fail(error, "Cannot derive BLE board address");
            // NimBLE stores address bytes least-significant first. Set the two
            // high bits for static random; guarantee both bit values below them.
            digest[5] |= 0xC0;
            digest[0] = (digest[0] & 0xFE) | 0x02;
            // The byte-pointer constructor expects MSB-first input and reverses
            // it. Preserve these native LSB-first bytes with the native overload.
            ble_addr_t nativeAddress{};
            nativeAddress.type = BLE_ADDR_RANDOM;
            std::memcpy(nativeAddress.val, digest, sizeof(nativeAddress.val));
            board.address = NimBLEAddress(nativeAddress);
            for (size_t previous = 0; previous < index; ++previous) {
                if (proposed[previous].uuid == board.uuid || proposed[previous].serial == board.serial ||
                    proposed[previous].address == board.address)
                    return fail(error, "Duplicate BLE board identity");
            }
        }
        if (!_mutex)
            _mutex = xSemaphoreCreateMutex();
        if (!_mutex)
            return fail(error, "Cannot allocate BLE state lock");
        stop();
        if (_server && _server->getConnectedCount() != 0)
            return fail(error, "Waiting for old Bluetooth connections to close");
        if (!_server) {
            if (!NimBLEDevice::init("Boardsesh gym fixture"))
                return fail(error, "Cannot initialize Bluetooth");
            NimBLEDevice::setMTU(247);
            _server = NimBLEDevice::createServer();
            if (!_server)
                return fail(error, "Cannot create Bluetooth service");
            _server->setCallbacks(this, false);
            ble_npl_event_init(&_expiryEvent, expiryEvent, this);
            _advertising = NimBLEDevice::getAdvertising();
        }
        if (!_gattReady) {
            NimBLEService* service = _server->getServiceByUUID(NUS_UUID);
            if (!service)
                service = _server->createService(NUS_UUID);
            if (!service)
                return fail(error, "Cannot create Bluetooth UART service");
            _tx = service->getCharacteristic(TX_UUID);
            if (!_tx)
                _tx = service->createCharacteristic(TX_UUID, NIMBLE_PROPERTY::NOTIFY);
            NimBLECharacteristic* rx = service->getCharacteristic(RX_UUID);
            if (!rx)
                rx = service->createCharacteristic(RX_UUID, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR,
                                                   MAX_WRITE_BYTES);
            if (!_tx || !rx)
                return fail(error, "Cannot create Bluetooth UART characteristics");
            rx->setCallbacks(this);
            if (!configureQuantumService())
                return fail(error, "Cannot create Quantum Bluetooth service");
            if (!_server->start())
                return fail(error, "Cannot start Bluetooth service");
            _gattReady = true;
        }
        {
            Lock lock(_mutex);
            _boards = std::move(proposed);
            _boardCount = boards.size();
            _controllers = {};
            _hasQuantum = false;
            for (size_t index = 0; index < _boardCount; ++index) {
                if (_boards[index].family == "quantum") {
                    _controllers[index].setValidDiodes(diodesByBoard[index]);
                    _hasQuantum = true;
                }
            }
            resetConnectionsLocked();
            _pending.fill(false);
            _writes.fill(0);
            _completed.fill(0);
            _rejected.fill(0);
            _updates = {};
        }
        _enabled = true;
        _needsConfiguration = true;
        if (!configureAll()) {
            stop();
            return fail(error, "Cannot advertise every configured board");
        }
        _needsConfiguration = false;
        _accepting.store(true);
        _lastEnsureAt = millis();
        error = "";
        return true;
    }

    void stop() {
        _enabled = false;
        _accepting.store(false);
        if (_mutex) {
            Lock lock(_mutex);
            _qaRunId = "";
            _qaHeartbeatAt = 0;
        }
        if (!_server)
            return;
        // stop() in NimBLE 2.5.2 clears a copy of its activity flags. Stop each
        // instance explicitly, then remove it only after stopping its radio.
        for (size_t index = 0; _advertising && index < _boardCount; ++index) {
            _advertising->stop(index);
            _advertising->removeInstance(index);
        }
        for (uint16_t handle : _server->getPeerDevices())
            _server->disconnect(handle);
        const unsigned long startedAt = millis();
        while (_server->getConnectedCount() != 0 && millis() - startedAt < 2000)
            delay(5);
        if (_mutex) {
            Lock lock(_mutex);
            _pending.fill(false);
            if (_server->getConnectedCount() == 0)
                resetConnectionsLocked();
        }
    }

    void loop() {
        if (_mutex) {
            Lock lock(_mutex);
            expireQaLocked();
        }
        if (!_enabled || millis() - _lastEnsureAt < 250)
            return;
        _lastEnsureAt = millis();
        if (!ble_hs_synced()) {
            _accepting.store(false);
            _needsConfiguration = true;
            return;
        }
        if (_needsConfiguration) {
            if (configureAll()) {
                _needsConfiguration = false;
                _accepting.store(true);
            }
            return;
        }
        // Serialize expiry with GATT callbacks so a recycled connection handle
        // can never receive a notification intended for a previous peer.
        if (_hasQuantum && !_expiryQueued.exchange(true))
            ble_npl_eventq_put(nimble_port_get_dflt_eventq(), &_expiryEvent);
        // A full host can refuse new connectable advertisements. Leave all
        // current links writable and restore missing sets when a slot opens.
        if (_server->getConnectedCount() >= _connections.size())
            return;
        for (size_t index = 0; index < _boardCount; ++index) {
            // Query the host, not NimBLE's cached isActive flags, which survive
            // host reset incorrectly in 2.5.2. Reconfigure missing controller data.
            if (ble_gap_ext_adv_active(index) == 0 && !_advertising->start(index)) {
                _accepting.store(false);
                _needsConfiguration = true;
            }
        }
    }

    bool takeUpdate(CompletedUpdate& update) {
        if (!_mutex)
            return false;
        Lock lock(_mutex);
        size_t selected = MAX_BOARDS;
        for (size_t index = 0; index < _boardCount; ++index) {
            if (_pending[index] && (selected == MAX_BOARDS || _updates[index].sequence < _updates[selected].sequence))
                selected = index;
        }
        if (selected == MAX_BOARDS)
            return false;
        // Keep the last complete decoded payload for USB QA evidence after the
        // display drains it. Never expose incomplete parser contents as a send.
        update = _updates[selected];
        _pending[selected] = false;
        return true;
    }

    unsigned connectionCount() const { return _connectionCount.load(); }

    bool startQa(const String& runId, String& error) {
        if (!_mutex || !validRunId(runId))
            return fail(error, "Invalid QA run ID or inactive fixture");
        Lock lock(_mutex);
        expireQaLocked();
        if (!_enabled || !_accepting.load())
            return fail(error, "Fixture is not ready");
        if (_qaRunId.length() != 0)
            return fail(error, "A QA run already owns the fixture");
        if (_connectionCount.load() != 0 || (_server && _server->getConnectedCount() != 0))
            return fail(error, "Disconnect existing Bluetooth clients before starting QA");
        _qaRunId = runId;
        _qaHeartbeatAt = millis();
        error = "";
        return true;
    }

    bool endQa(const String& runId, String& error) {
        if (!_mutex)
            return fail(error, "Fixture is not ready");
        Lock lock(_mutex);
        expireQaLocked();
        if (!ownsQaLocked(runId))
            return fail(error, "QA run does not own the fixture");
        _qaRunId = "";
        _qaHeartbeatAt = 0;
        error = "";
        return true;
    }

    // Renew without copying board payloads. Empty run IDs are read-only probes.
    bool renewQa(const String& runId, String& error) {
        if (!_mutex)
            return fail(error, "Fixture is not ready");
        Lock lock(_mutex);
        expireQaLocked();
        if (runId.length() != 0 && !ownsQaLocked(runId))
            return fail(error, "QA run does not own the fixture");
        if (runId.length() != 0)
            _qaHeartbeatAt = millis();
        error = "";
        return true;
    }

    // BLE callbacks can wait for bounded vector/string copies under this lock.
    // Sorting, JSON allocation and USB output happen after releasing it.
    bool snapshotQa(const String& runId, QaSnapshot& snapshot, String& error) {
        if (!_mutex)
            return fail(error, "Fixture is not ready");
        Lock lock(_mutex);
        expireQaLocked();
        if (runId.length() != 0 && !ownsQaLocked(runId))
            return fail(error, "QA run does not own the fixture");
        if (runId.length() != 0)
            _qaHeartbeatAt = millis();
        snapshot.runId = _qaRunId;
        snapshot.ready = _enabled && _accepting.load() && ble_hs_synced();
        snapshot.leaseRemainingMs = _qaRunId.length() == 0 ? 0 : QA_LEASE_MS - (millis() - _qaHeartbeatAt);
        snapshot.boards.clear();
        snapshot.boards.reserve(_boardCount);
        for (size_t index = 0; index < _boardCount; ++index) {
            QaBoardSnapshot board;
            board.uuid = _boards[index].uuid;
            board.writes = _writes[index];
            board.updates = _completed[index];
            board.rejected = _rejected[index];
            board.lastConnectionWins = lastConnectionWinsLocked(index);
            board.latest = _updates[index];
            board.latest.angle = _boards[index].angle;
            for (const Connection& connection : _connections) {
                if (connection.handle != BLE_HS_CONN_HANDLE_NONE && connection.boardIndex == index) {
                    board.handles.push_back(connection.handle);
                    board.activeConnections.push_back({connection.handle, connection.generation});
                }
            }
            snapshot.boards.push_back(std::move(board));
        }
        error = "";
        return true;
    }

    bool dropQa(const String& runId, const String& boardUuid, String& error) {
        if (!_mutex)
            return fail(error, "Fixture is not ready");
        std::array<uint16_t, MAX_BOARDS> handles{};
        size_t handleCount = 0;
        bool found = false;
        {
            Lock lock(_mutex);
            expireQaLocked();
            if (!ownsQaLocked(runId))
                return fail(error, "QA run does not own the fixture");
            for (size_t index = 0; index < _boardCount; ++index) {
                if (_boards[index].uuid != boardUuid)
                    continue;
                found = true;
                for (Connection& connection : _connections) {
                    if (connection.handle == BLE_HS_CONN_HANDLE_NONE || connection.boardIndex != index)
                        continue;
                    handles[handleCount++] = connection.handle;
                    releaseConnectionLocked(connection);
                }
                // Quantum commits the merged roster independently of its writers.
                if (_boards[index].family != "quantum")
                    _pending[index] = false;
            }
        }
        if (!found)
            return fail(error, "Unknown QA board UUID");
        for (size_t index = 0; index < handleCount; ++index)
            _server->disconnect(handles[index]);
        error = "";
        return true;
    }

    bool authDropQa(const String& runId, const String& boardUuid, uint16_t handle, uint64_t generation,
                    QaAuthDropResult& result, String& error) {
        result = {};
        if (!_mutex || !_server)
            return fail(error, "Fixture is not ready");
        if (!_authDropCompletion) {
            _authDropCompletion = xSemaphoreCreateBinary();
            if (!_authDropCompletion)
                return fail(error, "Cannot allocate authentication-drop completion");
            ble_npl_event_init(&_authDropEvent, authDropEvent, this);
        }
        {
            Lock lock(_mutex);
            expireQaLocked();
            if (!ownsQaLocked(runId))
                return fail(error, "QA run does not own the fixture");
            if (_authDrop.state != AuthDropState::Idle)
                return fail(error, "An authentication-drop request is still pending");
            if (handle == BLE_HS_CONN_HANDLE_NONE || generation == 0 || generation > 9007199254740991ULL)
                return fail(error, "Invalid authentication-drop connection identity");
            _authDrop = {};
            _authDrop.runId = runId;
            _authDrop.boardUuid = boardUuid;
            _authDrop.handle = handle;
            _authDrop.generation = generation;
            _authDrop.waiting = true;
            _authDrop.state = AuthDropState::Queued;
        }
        // Connection callbacks and this event share the NimBLE host task. A
        // generation cannot be replaced between validation and GAP termination.
        // Storage belongs to the fixture, never to this waiting stack frame.
        ble_npl_eventq_put(nimble_port_get_dflt_eventq(), &_authDropEvent);
        xSemaphoreTake(_authDropCompletion, pdMS_TO_TICKS(1000));
        Lock lock(_mutex);
        if (_authDrop.state == AuthDropState::Done) {
            // Also consume a completion that raced the wait's timeout.
            xSemaphoreTake(_authDropCompletion, 0);
            result = _authDrop.result;
            error = _authDrop.error;
            _authDrop.state = AuthDropState::Idle;
            return result.completed && result.gapReturnCode == 0;
        }
        _authDrop.waiting = false;
        if (_authDrop.state == AuthDropState::Queued) {
            _authDrop.state = AuthDropState::Canceled;
            return fail(error, "Authentication-drop timed out before execution; request canceled");
        }
        // An HCI command already executing cannot be recalled. Preserve this
        // distinction in USB evidence and reject repeats until it has finished.
        result = _authDrop.result;
        return fail(error, "Authentication-drop completion is unknown; do not retry");
    }

    bool isAdvertising(size_t boardIndex) const {
        return _enabled && boardIndex < _boardCount && ble_hs_synced() && ble_gap_ext_adv_active(boardIndex) != 0;
    }

    void appendStatus(JsonArray boards) const {
        if (!_mutex)
            return;
        // Copy bounded snapshots under the lock (including String allocations).
        // BLE callbacks may wait for copies, but not JSON serialization or I/O.
        std::array<Board, MAX_BOARDS> snapshot;
        std::array<unsigned, MAX_BOARDS> connections{}, writes{}, completed{}, rejected{};
        size_t boardCount;
        {
            Lock lock(_mutex);
            snapshot = _boards;
            boardCount = _boardCount;
            writes = _writes;
            completed = _completed;
            rejected = _rejected;
            for (const Connection& connection : _connections) {
                if (connection.handle != BLE_HS_CONN_HANDLE_NONE && connection.boardIndex < boardCount)
                    ++connections[connection.boardIndex];
            }
        }
        for (size_t index = 0; index < boardCount; ++index) {
            JsonObject board = index < boards.size() ? boards[index].as<JsonObject>() : boards.add<JsonObject>();
            board["uuid"] = snapshot[index].uuid;
            board["name"] = snapshot[index].name;
            board["address"] = snapshot[index].address.toString();
            board["advertising"] = isAdvertising(index);
            board["connections"] = connections[index];
            board["writes"] = writes[index];
            board["updates"] = completed[index];
            board["rejected"] = rejected[index];
        }
    }

  private:
    static constexpr size_t MAX_BOARDS = 4;
    // A four-player roster must fit a single notification, including ATT headers.
    static constexpr size_t MIN_QUANTUM_MTU = 3 + 4 + 4 * 37;
    static constexpr size_t MAX_WRITE_BYTES = 512;
    static constexpr size_t MAX_COMMANDS = 1024;
    static constexpr size_t MAX_MOON_BYTES = 2048;
    static constexpr unsigned long PARTIAL_TIMEOUT_MS = 2000;
    static constexpr unsigned long QA_LEASE_MS = 30000;
    static constexpr const char* NUS_UUID = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";
    static constexpr const char* RX_UUID = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E";
    static constexpr const char* TX_UUID = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E";
    static constexpr const char* AURORA_UUID = "4488B571-7806-4DF6-BCFF-A2897E4953FF";

    static constexpr const char* QUANTUM_UUID = "fff0";

    struct Lock {
        explicit Lock(SemaphoreHandle_t mutex) : mutex(mutex) { xSemaphoreTake(mutex, portMAX_DELAY); }
        ~Lock() { xSemaphoreGive(mutex); }
        SemaphoreHandle_t mutex;
    };
    struct Board {
        String uuid, serial, family, name;
        NimBLEAddress address{};
        int angle = 0;
        int rows = 18;
        uint8_t model = 0;
    };
    enum class MoonStage { Idle, Config, Hash, Payload };
    struct Connection {
        uint16_t handle = BLE_HS_CONN_HANDLE_NONE;
        size_t boardIndex = MAX_BOARDS;
        uint64_t generation = 0;
        bool authDropAccepted = false;
        bool subscribed = false;
        AuroraProtocol aurora;
        MoonBoardProtocol moon;
        std::vector<uint8_t> frame;
        std::string moonFrame;
        MoonStage moonStage = MoonStage::Idle;
        unsigned version = 0;
        size_t commandCount = 0;
        unsigned long lastInputAt = 0;

        void clearParser() {
            aurora.clear();
            moon.clear();
            frame.clear();
            moonFrame.clear();
            moonStage = MoonStage::Idle;
            version = 0;
            commandCount = 0;
            lastInputAt = 0;
        }
    };
    enum class AuthDropState { Idle, Queued, Executing, Done, Canceled };
    struct AuthDropRequest {
        AuthDropState state = AuthDropState::Idle;
        String runId, boardUuid, error;
        uint16_t handle = BLE_HS_CONN_HANDLE_NONE;
        uint64_t generation = 0;
        bool waiting = false;
        QaAuthDropResult result;
    };
    SemaphoreHandle_t _mutex = nullptr;
    SemaphoreHandle_t _authDropCompletion = nullptr;
    ble_npl_event _authDropEvent{};
    AuthDropRequest _authDrop;
    NimBLEServer* _server = nullptr;
    NimBLECharacteristic* _tx = nullptr;
    NimBLECharacteristic* _notify = nullptr;
    NimBLECharacteristic* _write = nullptr;
    NimBLECharacteristic* _state = nullptr;
    NimBLECharacteristic* _metadata = nullptr;
    std::array<quantum::Controller, MAX_BOARDS> _controllers{};
    bool _hasQuantum = false;
    ble_npl_event _expiryEvent{};
    std::atomic<bool> _expiryQueued{false};
    NimBLEExtAdvertising* _advertising = nullptr;
    std::array<Board, MAX_BOARDS> _boards{};
    std::array<Connection, MAX_BOARDS> _connections{};
    std::array<CompletedUpdate, MAX_BOARDS> _updates{};
    std::array<bool, MAX_BOARDS> _pending{};
    std::array<unsigned, MAX_BOARDS> _writes{}, _completed{}, _rejected{};
    std::atomic<unsigned> _connectionCount{0};
    std::atomic<bool> _accepting{false};
    size_t _boardCount = 0;
    uint64_t _sequence = 0;
    uint64_t _connectionSequence = 0;
    bool _enabled = false;
    bool _gattReady = false;
    bool _needsConfiguration = false;
    unsigned long _lastEnsureAt = 0;
    String _qaRunId;
    unsigned long _qaHeartbeatAt = 0;

    static bool fail(String& error, const char* message) {
        error = message;
        return false;
    }

    static void authDropEvent(ble_npl_event* event) {
        static_cast<FixtureBle*>(ble_npl_event_get_arg(event))->runAuthDropOnHost();
    }

    Connection* authDropTargetLocked() {
        expireQaLocked();
        if (!ownsQaLocked(_authDrop.runId)) {
            _authDrop.error = "QA run does not own the fixture";
            return nullptr;
        }
        if (!_enabled || !_accepting.load() || !ble_hs_synced()) {
            _authDrop.error = "Fixture is not ready";
            return nullptr;
        }
        for (size_t index = 0; index < _boardCount; ++index) {
            if (_boards[index].uuid != _authDrop.boardUuid)
                continue;
            Connection* target = nullptr;
            size_t logicalCount = 0, radioCount = 0;
            uint16_t radioHandle = BLE_HS_CONN_HANDLE_NONE;
            for (Connection& connection : _connections) {
                if (connection.handle != BLE_HS_CONN_HANDLE_NONE && connection.boardIndex == index) {
                    ++logicalCount;
                    target = &connection;
                }
            }
            for (const uint16_t handle : _server->getPeerDevices()) {
                ble_gap_conn_desc descriptor{};
                if (ble_gap_conn_find(handle, &descriptor) == 0 &&
                    NimBLEAddress(descriptor.our_ota_addr) == _boards[index].address) {
                    ++radioCount;
                    radioHandle = handle;
                }
            }
            if (logicalCount != 1 || radioCount != 1) {
                _authDrop.error = "Authentication-drop requires exactly one board connection";
                return nullptr;
            }
            if (radioHandle != _authDrop.handle || target->handle != _authDrop.handle ||
                target->generation != _authDrop.generation || target->authDropAccepted) {
                _authDrop.error = "Authentication-drop connection is stale or already terminating";
                return nullptr;
            }
            return target;
        }
        _authDrop.error = "Unknown QA board UUID";
        return nullptr;
    }

    void runAuthDropOnHost() {
        uint16_t handle;
        uint64_t generation;
        {
            Lock lock(_mutex);
            if (_authDrop.state == AuthDropState::Canceled) {
                _authDrop.state = AuthDropState::Idle;
                return;
            }
            if (_authDrop.state != AuthDropState::Queued)
                return;
            Connection* target = authDropTargetLocked();
            if (!target) {
                _authDrop.state = AuthDropState::Done;
                xSemaphoreGive(_authDropCompletion);
                return;
            }
            handle = target->handle;
            generation = target->generation;
            _authDrop.result.attempted = true;
            _authDrop.state = AuthDropState::Executing;
        }
        // The C++ wrapper reports true even for already-ended links. Keep the
        // raw result: zero proves command acceptance, not the peer's error code.
        const int gapReturnCode = ble_gap_terminate(handle, BLE_ERR_AUTH_FAIL);
        Lock lock(_mutex);
        _authDrop.result.completed = true;
        _authDrop.result.gapReturnCode = gapReturnCode;
        if (gapReturnCode == 0) {
            for (Connection& connection : _connections) {
                if (connection.handle == handle && connection.generation == generation) {
                    connection.authDropAccepted = true;
                    connection.clearParser();
                    if (_boards[connection.boardIndex].family != "quantum")
                        _pending[connection.boardIndex] = false;
                    break;
                }
            }
        } else {
            _authDrop.error = "Bluetooth stack rejected the authentication-drop command";
        }
        // Count this link until its actual disconnect callback. Suppress its
        // later writes now, without manufacturing evidence of disconnection.
        if (_authDrop.waiting) {
            _authDrop.state = AuthDropState::Done;
            xSemaphoreGive(_authDropCompletion);
        } else {
            _authDrop.state = AuthDropState::Idle;
        }
    }

    static bool validRunId(const String& runId) {
        if (runId.length() == 0 || runId.length() > 80)
            return false;
        for (const char character : runId) {
            if (!((character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') ||
                  (character >= '0' && character <= '9') || character == '-' || character == '_'))
                return false;
        }
        return true;
    }

    bool ownsQaLocked(const String& runId) const {
        return runId.length() != 0 && _qaRunId.length() != 0 && _qaRunId == runId;
    }

    void expireQaLocked() {
        if (_qaRunId.length() != 0 && millis() - _qaHeartbeatAt >= QA_LEASE_MS) {
            _qaRunId = "";
            _qaHeartbeatAt = 0;
        }
    }

    void releaseConnectionLocked(Connection& connection) {
        connection.handle = BLE_HS_CONN_HANDLE_NONE;
        connection.boardIndex = MAX_BOARDS;
        connection.authDropAccepted = false;
        connection.clearParser();
        _connectionCount.fetch_sub(1);
    }

    void resetConnectionsLocked() {
        for (Connection& connection : _connections) {
            connection.handle = BLE_HS_CONN_HANDLE_NONE;
            connection.boardIndex = MAX_BOARDS;
            connection.authDropAccepted = false;
            connection.clearParser();
        }
        _connectionCount.store(0);
        _qaRunId = "";
        _qaHeartbeatAt = 0;
    }

    // Stock Kilter and Tension controllers keep advertising and drop the
    // earlier phone when another one connects. Current MoonBoard boxes accept
    // several phones at once, so a MoonBoard keeps concurrent links unless a
    // QA run owns the fixture. Quantum always allows concurrent players.
    bool lastConnectionWinsLocked(size_t boardIndex) const {
        const String& family = _boards[boardIndex].family;
        return family != "quantum" && (family != "moonboard" || _qaRunId.length() != 0);
    }

    bool configureAll() {
        if (!_advertising || !ble_hs_synced())
            return false;
        for (size_t index = 0; index < _boardCount; ++index) {
            _advertising->stop(index);
            _advertising->removeInstance(index);
            NimBLEExtAdvertisement advertisement;
            advertisement.setLegacyAdvertising(true);
            advertisement.setConnectable(true);
            advertisement.setScannable(true);
            advertisement.setAddress(_boards[index].address);
            advertisement.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP);
            advertisement.addServiceUUID(_boards[index].family == "quantum"     ? QUANTUM_UUID
                                         : _boards[index].family == "moonboard" ? NUS_UUID
                                                                                : AURORA_UUID);
            NimBLEExtAdvertisement scanResponse;
            scanResponse.setName(_boards[index].name.c_str());
            if (!_advertising->setInstanceData(index, advertisement) ||
                !_advertising->setScanResponseData(index, scanResponse) || !_advertising->start(index))
                return false;
        }
        return true;
    }

    void onConnect(NimBLEServer* server, NimBLEConnInfo& info) override {
        ble_gap_conn_desc descriptor{};
        bool accepted = false;
        std::array<uint16_t, MAX_BOARDS> superseded{};
        size_t supersededCount = 0;
        if (_accepting.load() && ble_gap_conn_find(info.getConnHandle(), &descriptor) == 0) {
            const NimBLEAddress localAddress(descriptor.our_ota_addr);
            Lock lock(_mutex);
            expireQaLocked();
            if (_accepting.load()) {
                for (size_t index = 0; index < _boardCount && !accepted; ++index) {
                    if (localAddress != _boards[index].address)
                        continue;
                    if (lastConnectionWinsLocked(index)) {
                        for (Connection& connection : _connections) {
                            if (connection.handle != BLE_HS_CONN_HANDLE_NONE && connection.boardIndex == index) {
                                superseded[supersededCount++] = connection.handle;
                                releaseConnectionLocked(connection);
                            }
                        }
                        _pending[index] = false;
                    }
                    for (Connection& connection : _connections) {
                        if (connection.handle != BLE_HS_CONN_HANDLE_NONE)
                            continue;
                        connection.clearParser();
                        connection.subscribed = false;
                        connection.handle = info.getConnHandle();
                        connection.boardIndex = index;
                        connection.generation = ++_connectionSequence;
                        connection.authDropAccepted = false;
                        _connectionCount.fetch_add(1);
                        accepted = true;
                        break;
                    }
                }
            }
        }
        // NimBLE may synchronously invoke onDisconnect. Never call it while
        // holding our state lock; old handles have already lost write access.
        for (size_t index = 0; index < supersededCount; ++index)
            server->disconnect(superseded[index]);
        if (!accepted)
            server->disconnect(info.getConnHandle());
    }

    void onDisconnect(NimBLEServer*, NimBLEConnInfo& info, int) override {
        Lock lock(_mutex);
        for (Connection& connection : _connections) {
            if (connection.handle == info.getConnHandle()) {
                releaseConnectionLocked(connection);
                break;
            }
        }
    }

    bool configureQuantumService() {
        NimBLEService* service = _server->getServiceByUUID(QUANTUM_UUID);
        if (!service)
            service = _server->createService(QUANTUM_UUID);
        if (!service)
            return false;
        auto configure = [&](const char* uuid, uint32_t properties) {
            auto* characteristic = service->getCharacteristic(uuid);
            if (!characteristic)
                characteristic = service->createCharacteristic(uuid, properties);
            if (characteristic)
                characteristic->setCallbacks(this);
            return characteristic;
        };
        _notify = configure("fff1", NIMBLE_PROPERTY::NOTIFY);
#ifdef GYM_FIXTURE_QUANTUM_QBB
        _write = configure("fff2", NIMBLE_PROPERTY::WRITE_NR);
#else
        _write = configure("fff2", NIMBLE_PROPERTY::WRITE);
#endif
        _state = configure("fff4", NIMBLE_PROPERTY::READ);
        _metadata = configure("fff5", NIMBLE_PROPERTY::READ);
        if (!_notify || !_write || !_state || !_metadata)
            return false;
        return true;
    }

    Connection* quantumConnectionLocked(uint16_t handle) {
        if (!_accepting.load())
            return nullptr;
        for (auto& peer : _connections) {
            if (peer.handle == handle && !peer.authDropAccepted && peer.boardIndex < _boardCount &&
                _boards[peer.boardIndex].family == "quantum")
                return &peer;
        }
        return nullptr;
    }

    void onSubscribe(NimBLECharacteristic* characteristic, NimBLEConnInfo& info, uint16_t subscription) override {
        if (characteristic != _notify)
            return;
        Lock lock(_mutex);
        if (auto* peer = quantumConnectionLocked(info.getConnHandle()))
            peer->subscribed = (subscription & 1) != 0;
    }

    // Every read sets a fresh value, including empty results for foreign identities.
    void onRead(NimBLECharacteristic* characteristic, NimBLEConnInfo& info) override {
        std::vector<uint8_t> bytes;
        Delivery expiry;
        {
            Lock lock(_mutex);
            if (auto* peer = quantumConnectionLocked(info.getConnHandle())) {
                const size_t index = peer->boardIndex;
                if (characteristic == _metadata) {
                    const auto metadata = quantum::metadata(_boards[index].model);
                    bytes.assign(metadata.begin(), metadata.end());
                } else if (characteristic == _state) {
                    const uint32_t now = millis();
                    expiry = quantumReplyLocked(index, _controllers[index].expire(now), nullptr);
                    bytes = _controllers[index].roster(now);
                }
            }
        }
        // NimBLE caches long-read continuations across centrals. Require a
        // full roster to fit before exposing the controller during setup.
        if (ble_att_mtu(info.getConnHandle()) < MIN_QUANTUM_MTU)
            bytes.clear();
        characteristic->setValue(bytes);
        deliver(expiry);
    }

    void publishQuantumLocked(size_t index, const Connection* sender) {
        const auto& controller = _controllers[index];
        auto& update = _updates[index];
        update = {};
        update.boardIndex = index;
        update.sequence = ++_sequence;
        update.angle = _boards[index].angle;
        if (sender) {
            update.connectionHandle = sender->handle;
            update.connectionGeneration = sender->generation;
        }
        auto paint = [&](uint32_t color, const std::vector<uint16_t>& diodes) {
            for (uint16_t position : diodes)
                update.commands.push_back({position, static_cast<uint8_t>(color >> 16),
                                           static_cast<uint8_t>(color >> 8), static_cast<uint8_t>(color)});
        };
        for (const auto& layer : controller.layers()) {
            update.layerColors.push_back(layer.color);
            update.layerDiodes.push_back(layer.diodes);
            paint(layer.color, layer.diodes);
        }
        if (controller.wallLit())
            paint(controller.wallColor(), controller.validDiodes());
        _pending[index] = true;
        ++_completed[index];
    }

    struct Delivery {
        std::vector<uint8_t> bytes;
        quantum::Bytes roster;
        std::vector<uint16_t> handles;
    };

    Delivery quantumReplyLocked(size_t index, quantum::Reply reply, const Connection* sender) {
        if (reply.rejected)
            ++_rejected[index];
        if (reply.changed)
            publishQuantumLocked(index, sender);
        Delivery delivery;
        if (!reply.bytes.empty()) {
            delivery.bytes = std::move(reply.bytes);
            // The app publishes roster frames, not individual removal events.
            // Preserve the event and release the colour on all subscribed phones.
            delivery.roster = std::move(reply.followupRoster);
            for (const auto& peer : _connections) {
                if (peer.boardIndex == index && peer.subscribed && !peer.authDropAccepted &&
                    (reply.changed || sender == &peer))
                    delivery.handles.push_back(peer.handle);
            }
        }
        return delivery;
    }

    // Only called on the NimBLE host task, outside the coordinator mutex.
    void deliver(const Delivery& delivery) {
        for (const uint16_t handle : delivery.handles) {
            if (delivery.bytes.size() + 3 <= ble_att_mtu(handle))
                _notify->notify(delivery.bytes.data(), delivery.bytes.size(), handle);
            if (!delivery.roster.empty() && delivery.roster.size() + 3 <= ble_att_mtu(handle))
                _notify->notify(delivery.roster.data(), delivery.roster.size(), handle);
        }
    }

    void writeQuantum(uint16_t handle, const uint8_t* bytes, size_t size) {
        Delivery expiry, result;
        {
            Lock lock(_mutex);
            auto* peer = quantumConnectionLocked(handle);
            if (!peer)
                return;
            const size_t index = peer->boardIndex;
            const uint32_t now = millis();
            ++_writes[index];
            expiry = quantumReplyLocked(index, _controllers[index].expire(now), nullptr);
            if (ble_att_mtu(handle) < MIN_QUANTUM_MTU) {
                const uint8_t failed = size > 1 ? bytes[1] : 0;
                result = quantumReplyLocked(index, {{1, static_cast<uint8_t>(failed | 0x80), 1}, false, true}, peer);
            } else {
                result = quantumReplyLocked(index, _controllers[index].write(bytes, size, now), peer);
            }
        }
        deliver(expiry);
        deliver(result);
    }

    static void expiryEvent(ble_npl_event* event) {
        auto* fixture = static_cast<FixtureBle*>(ble_npl_event_get_arg(event));
        fixture->expireQuantum();
        fixture->_expiryQueued.store(false);
    }

    void expireQuantum() {
        for (size_t index = 0; index < MAX_BOARDS; ++index) {
            Delivery result;
            {
                Lock lock(_mutex);
                if (!_accepting.load() || index >= _boardCount)
                    return;
                if (_boards[index].family != "quantum")
                    continue;
                result = quantumReplyLocked(index, _controllers[index].expire(millis()), nullptr);
            }
            deliver(result);
        }
    }

    void onWrite(NimBLECharacteristic* characteristic, NimBLEConnInfo& info) override {
        if (!_accepting.load())
            return;
        const auto payload = characteristic->getValue();
        if (characteristic == _write) {
            writeQuantum(info.getConnHandle(), payload.data(), payload.size());
            return;
        }
        Lock lock(_mutex);
        if (!_accepting.load())
            return;
        for (Connection& connection : _connections) {
            if (connection.handle != info.getConnHandle() || connection.boardIndex >= _boardCount ||
                connection.authDropAccepted)
                continue;
            if (_boards[connection.boardIndex].family == "quantum")
                return;
            ++_writes[connection.boardIndex];
            if (payload.size() == 0)
                return;
            if (payload.size() > MAX_WRITE_BYTES) {
                connection.clearParser();
                ++_rejected[connection.boardIndex];
                return;
            }
            const unsigned long now = millis();
            if (connection.lastInputAt != 0 && now - connection.lastInputAt > PARTIAL_TIMEOUT_MS)
                connection.clearParser();
            connection.lastInputAt = now;
            for (size_t index = 0; index < payload.size(); ++index) {
                if (_boards[connection.boardIndex].family == "moonboard")
                    receiveMoonByte(connection, payload[index]);
                else
                    receiveAuroraByte(connection, payload[index]);
            }
            return;
        }
    }

    void publishLocked(Connection& connection, const std::vector<LedCommand>& commands) {
        if (commands.size() > MAX_COMMANDS) {
            ++_rejected[connection.boardIndex];
            return;
        }
        CompletedUpdate& update = _updates[connection.boardIndex];
        update.boardIndex = connection.boardIndex;
        update.sequence = ++_sequence;
        update.commands = commands;
        update.angle = _boards[connection.boardIndex].angle;
        update.connectionHandle = connection.handle;
        update.connectionGeneration = connection.generation;
        _pending[connection.boardIndex] = true;
        ++_completed[connection.boardIndex];
    }

    void resetAuroraSequence(Connection& connection) {
        connection.aurora.clear();
        connection.version = 0;
        connection.commandCount = 0;
        ++_rejected[connection.boardIndex];
    }

    void receiveAuroraByte(Connection& connection, uint8_t byte) {
        auto& frame = connection.frame;
        if (frame.empty() && byte != FRAME_SOH)
            return;
        frame.push_back(byte);
        while (frame.size() >= 4) {
            if (frame[0] != FRAME_SOH || frame[1] == 0 || frame[3] != FRAME_STX) {
                frame.erase(frame.begin());
                resetAuroraSequence(connection);
                continue;
            }
            const size_t frameSize = frame[1] + 5;
            if (frame.size() < frameSize)
                return;
            const uint8_t command = frame[4];
            const bool v2 = command == 'P' || command == 'N' || command == 'M' || command == 'O';
            const bool v3 = command == 'T' || command == 'R' || command == 'Q' || command == 'S';
            uint8_t checksum = 0;
            for (size_t index = 4; index < frameSize - 1; ++index)
                checksum += frame[index];
            if ((!v2 && !v3) || frame[frameSize - 1] != FRAME_ETX ||
                frame[2] != static_cast<uint8_t>(checksum ^ 0xFF) || (frame[1] - 1) % (v2 ? 2 : 3) != 0) {
                frame.erase(frame.begin());
                resetAuroraSequence(connection);
                continue;
            }
            const size_t count = (frame[1] - 1) / (v2 ? 2 : 3);
            const bool first = command == 'N' || command == 'R';
            const bool only = command == 'P' || command == 'T';
            const bool last = command == 'O' || command == 'S';
            if (first || only) {
                connection.aurora.clear();
                connection.version = only ? 0 : (v2 ? 2 : 3);
                connection.commandCount = 0;
            }
            const bool sequenceValid = only || first || connection.version == (v2 ? 2u : 3u);
            if (!sequenceValid || connection.commandCount + count > MAX_COMMANDS) {
                resetAuroraSequence(connection);
            } else {
                connection.commandCount += count;
                if (connection.aurora.addData(frame.data(), frameSize))
                    publishLocked(connection, connection.aurora.getLedCommands());
                if (only || last) {
                    connection.version = 0;
                    connection.commandCount = 0;
                }
            }
            frame.erase(frame.begin(), frame.begin() + frameSize);
        }
    }

    void receiveMoonByte(Connection& connection, uint8_t byte) {
        const char character = static_cast<char>(byte);
        if (character == '~') {
            connection.moonFrame = "~";
            connection.moonStage = MoonStage::Config;
            return;
        }
        if (character == 'l' && connection.moonStage != MoonStage::Payload) {
            if (connection.moonStage == MoonStage::Config)
                connection.moonFrame += character;
            else
                connection.moonFrame = "l";
            connection.moonStage = MoonStage::Hash;
            return;
        }
        if (connection.moonStage == MoonStage::Idle)
            return;
        if (connection.moonFrame.size() >= MAX_MOON_BYTES) {
            connection.moonFrame.clear();
            connection.moonStage = MoonStage::Idle;
            ++_rejected[connection.boardIndex];
            return;
        }
        if (connection.moonStage == MoonStage::Config) {
            // The manufacturer Mini flag may accompany the additional-LED
            // flag. Geometry still comes from the configured layout; retain D
            // for the shared decoder instead of dropping it when M follows.
            if ((character == 'D' || character == 'M') && connection.moonFrame.find(character) == std::string::npos) {
                connection.moonFrame += character;
                return;
            }
            if (character == 'l') {
                connection.moonFrame += character;
                connection.moonStage = MoonStage::Hash;
                return;
            }
        } else if (connection.moonStage == MoonStage::Hash && character == '#') {
            connection.moonFrame += character;
            connection.moonStage = MoonStage::Payload;
            return;
        } else if (connection.moonStage == MoonStage::Payload) {
            connection.moonFrame += character;
            if (character != '#')
                return;
            completeMoonFrame(connection);
        }
        connection.moonFrame.clear();
        connection.moonStage = MoonStage::Idle;
    }

    void completeMoonFrame(Connection& connection) {
        const std::string& frame = connection.moonFrame;
        const size_t opening = frame.find('#');
        const size_t end = frame.size() - 1;
        size_t tokens = 0;
        const int rows = _boards[connection.boardIndex].rows;
        size_t cursor = opening + 1;
        while (cursor < end) {
            const char role = frame[cursor++];
            if (std::strchr("SsRrPpLlMmFfEe", role) == nullptr || cursor >= end || frame[cursor] < '0' ||
                frame[cursor] > '9') {
                ++_rejected[connection.boardIndex];
                return;
            }
            unsigned position = 0;
            while (cursor < end && frame[cursor] >= '0' && frame[cursor] <= '9') {
                position = position * 10 + frame[cursor++] - '0';
                if (position >= static_cast<unsigned>(11 * rows)) {
                    ++_rejected[connection.boardIndex];
                    return;
                }
            }
            if (++tokens > static_cast<size_t>(11 * rows) ||
                (cursor < end && (frame[cursor++] != ',' || cursor == end))) {
                ++_rejected[connection.boardIndex];
                return;
            }
        }
        connection.moon.clear();
        if (!connection.moon.addData(reinterpret_cast<const uint8_t*>(frame.data()), frame.size())) {
            ++_rejected[connection.boardIndex];
            return;
        }
        const auto& problem = connection.moon.getDecodedProblem();
        if (problem.holds.size() != tokens) {
            ++_rejected[connection.boardIndex];
            return;
        }
        std::vector<LedCommand> commands;
        commands.reserve(tokens * 2);
        size_t commandIndex = 0;
        for (const auto& hold : problem.holds) {
            commands.push_back(problem.ledCommands[commandIndex++]);
            if (hold.hasAuxMarker)
                ++commandIndex;  // Replace the legacy parser's fixed 18-row auxiliary mapping.
            const int column = hold.serialPosition / rows;
            const int offset = hold.serialPosition % rows;
            if (problem.lightsAboveHolds && hold.token != 'E' && hold.token != 'e' && offset > 0 && offset < rows - 1) {
                const int adjacent = hold.serialPosition + (column % 2 == 0 ? 1 : -1);
                commands.push_back(LedCommand{adjacent, 255, 255, 0});
            }
        }
        // Positions remain manufacturer wire positions, including Mini's
        // 12-row serpentine order. The downloaded geometry owns pixel mapping.
        publishLocked(connection, commands);
    }
};

}  // namespace gym_fixture
