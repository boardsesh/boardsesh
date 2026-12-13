#include "ble.h"

#include <cstdio>
#include <cstdlib>
#include <initializer_list>
#include <log_buffer.h>

using gym_fixture::CompletedUpdate;
static unsigned checks = 0;
#define CHECK(expression)                                                      \
    do {                                                                       \
        ++checks;                                                              \
        if (!(expression)) {                                                   \
            std::fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #expression); \
            std::abort();                                                      \
        }                                                                      \
    } while (false)

FixtureJsonNode makeBoard(const char* family, const char* uuid, const char* serial, int layout) {
    FixtureJsonNode board;
    board.object["uuid"] = uuid;
    board.object["serialNumber"] = serial;
    board.object["boardType"] = family;
    const std::string name =
        std::string(family) == "moonboard"
            ? std::string("MoonBoard A#") + serial
            : std::string(std::string(family) == "kilter" ? "Kilter" : "Tension") + " Board#" + serial + "@3";
    board.object["advertisedName"] = name.c_str();
    board.object["angle"] = 40;
    board.object["layoutId"] = layout;
    return board;
}
std::vector<uint8_t> frame(uint8_t command, std::initializer_list<uint16_t> positions) {
    std::vector<uint8_t> body{command};
    for (auto position : positions) {
        body.push_back(position & 255);
        body.push_back(position >> 8);
        body.push_back(28);
    }
    uint8_t checksum = 0;
    for (auto byte : body)
        checksum += byte;
    std::vector<uint8_t> bytes{1, static_cast<uint8_t>(body.size()), static_cast<uint8_t>(checksum ^ 255), 2};
    bytes.insert(bytes.end(), body.begin(), body.end());
    bytes.push_back(3);
    return bytes;
}

std::array<uint8_t, 6> addressFor(const char* identitySuffix) {
    std::string identity("\x00\x01\x02\x03\x04\x05", 6);
    identity += identitySuffix;
    uint8_t digest[32];
    CHECK(mbedtls_sha256(reinterpret_cast<const uint8_t*>(identity.data()), identity.size(), digest, 0) == 0);
    digest[5] |= 0xc0;
    digest[0] = (digest[0] & 0xfe) | 0x02;
    return {digest[0], digest[1], digest[2], digest[3], digest[4], digest[5]};
}

int main() {
    Logger.enableSerial(false);
    const uint8_t displayOrderAddress[]{0xc2, 0x12, 0x34, 0x56, 0x78, 0x9a};
    const NimBLEAddress fromDisplayOrder(displayOrderAddress, BLE_ADDR_RANDOM);
    CHECK(fromDisplayOrder.address.val[5] == 0xc2 && fromDisplayOrder.address.val[0] == 0x9a);
    CHECK(fromDisplayOrder.toString() == "c2:12:34:56:78:9a");
    CHECK(NimBLEAddress(fromDisplayOrder.address) == fromDisplayOrder);
    FixtureJsonNode manifest;
    manifest.object["gymUuid"] = "production-qa-gym";
    manifest.object["boards"].array = {makeBoard("kilter", "board-kilter", "99000001", 8),
                                       makeBoard("tension", "board-tension", "99000002", 10),
                                       makeBoard("moonboard", "board-moon", "99000003", 3)};
    gym_fixture::FixtureBle fixture;
    String error;
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    for (size_t index = 0; index < 3; index++)
        CHECK(fixture.isAdvertising(index));
    auto addresses = fixture_ble_host::addresses;
    for (size_t index = 0; index < 3; ++index) {
        auto address = addresses[index];
        CHECK((address.val[5] & 0xc0) == 0xc0);
        CHECK((address.val[0] & 0x03) == 0x02);
    }
    auto* service = NimBLEDevice::server.getServiceByUUID("6E400001-B5A3-F393-E0A9-E50E24DCCA9E");
    auto* rx = service->getCharacteristic("6E400002-B5A3-F393-E0A9-E50E24DCCA9E");
    auto write = [&](uint16_t handle, const std::vector<uint8_t>& bytes) { rx->write(handle, bytes); };
    auto moon = [&](uint16_t handle, const char* text) {
        write(handle, std::vector<uint8_t>(text, text + std::strlen(text)));
    };
    CompletedUpdate update;
    for (size_t index = 0; index < 3; index++)
        NimBLEDevice::server.connect(index, 10 + index);
    CHECK(fixture.connectionCount() == 3);
    auto first = frame('T', {123});
    write(10, {first.begin(), first.begin() + 3});
    CHECK(!fixture.takeUpdate(update));
    write(11, frame('T', {777}));
    write(10, {first.begin() + 3, first.end()});
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 1 && update.commands[0].position == 777);
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 0 && update.commands[0].position == 123);
    write(10, frame('R', {4}));
    write(11, frame('S', {99}));
    CHECK(!fixture.takeUpdate(update));
    write(10, frame('S', {8}));
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 0 && update.commands.size() == 2 &&
          update.commands[1].position == 8);
    auto invalid = frame('T', {1});
    invalid[2] ^= 1;
    write(10, invalid);
    CHECK(!fixture.takeUpdate(update));
    invalid = frame('T', {});
    invalid.insert(invalid.end() - 1, 42);
    invalid[1] = 2;
    invalid[2] = static_cast<uint8_t>((84 + 42) ^ 255);
    write(10, invalid);
    CHECK(!fixture.takeUpdate(update));
    write(10, frame('S', {4}));
    CHECK(!fixture.takeUpdate(update));
    std::vector<uint8_t> body{'R'};
    for (unsigned i = 0; i < 84; i++) {
        body.push_back(i);
        body.push_back(0);
        body.push_back(28);
    }
    auto packet = [&](uint8_t command) {
        body[0] = command;
        uint8_t sum = 0;
        for (auto byte : body)
            sum += byte;
        std::vector<uint8_t> bytes{1, 253, static_cast<uint8_t>(sum ^ 255), 2};
        bytes.insert(bytes.end(), body.begin(), body.end());
        bytes.push_back(3);
        return bytes;
    };
    write(10, packet('R'));
    for (unsigned count = 0; count < 20; count++)
        write(10, packet('Q'));
    write(10, frame('S', {1}));
    CHECK(!fixture.takeUpdate(update));
    write(10, frame('T', {}));
    CHECK(fixture.takeUpdate(update) && update.commands.empty());
    write(10, frame('T', {1}));
    write(11, frame('T', {2}));
    write(10, frame('T', {3}));
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 1 && update.commands[0].position == 2);
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 0 && update.commands[0].position == 3);
    moon(12, "l#S");
    CHECK(!fixture.takeUpdate(update));
    moon(12, "0,P17,E197#");
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 2 && update.commands.size() == 3 &&
          update.commands.back().position == 197);
    moon(12, "l#Snope#");
    CHECK(!fixture.takeUpdate(update));
    moon(12, "l#S198#");
    CHECK(!fixture.takeUpdate(update));
    moon(12, "l#S0,#");
    CHECK(!fixture.takeUpdate(update));
    moon(12, "~Dl#S1,E5#");
    CHECK(fixture.takeUpdate(update) && update.commands.size() == 3 && update.commands[1].position == 2 &&
          update.commands[1].r == 255 && update.commands[1].g == 255);
    moon(12, "l##");
    CHECK(fixture.takeUpdate(update) && update.commands.empty());
    manifest.object["boards"].array[2].object["layoutId"] = 6;
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.connectionCount() == 0);
    for (size_t index = 0; index < 3; index++)
        CHECK(std::memcmp(addresses[index].val, fixture_ble_host::addresses[index].val, 6) == 0);
    NimBLEDevice::server.connect(2, 22);
    moon(22, "~Ml#S10,P11,E131#");
    CHECK(fixture.takeUpdate(update) && update.commands.size() == 3 && update.commands.back().position == 131);
    moon(22, "~MDl#S10#");
    CHECK(fixture.takeUpdate(update) && update.commands.size() == 2 && update.commands.back().position == 11);
    moon(22, "~DMl#P13#");
    CHECK(fixture.takeUpdate(update) && update.commands.size() == 2 && update.commands.back().position == 12);
    moon(22, "l#S132#");
    CHECK(!fixture.takeUpdate(update));
    fixture_ble_host::synced = false;
    fixtureBleTestMillis += 300;
    fixture.loop();
    moon(22, "l#S10#");
    CHECK(!fixture.takeUpdate(update));
    NimBLEDevice::server.disconnect(22);
    fixture_ble_host::active.fill(false);
    fixture_ble_host::configured.fill(false);
    fixture_ble_host::synced = true;
    fixtureBleTestMillis += 300;
    fixture.loop();
    for (size_t index = 0; index < 3; index++)
        CHECK(fixture.isAdvertising(index));
    NimBLEDevice::server.connect(2, 23);
    moon(23, "l#S10#");
    CHECK(fixture.takeUpdate(update) && update.commands[0].position == 10);
    fixture.stop();
    CHECK(fixture.connectionCount() == 0);
    for (size_t index = 0; index < 3; index++)
        CHECK(!fixture.isAdvertising(index));
    NimBLEDevice::server.connect(0, 50);
    CHECK(fixture.connectionCount() == 0 && fixture_ble_host::peers.empty());
    manifest.object["boards"].array[0] = makeBoard("kilter", "board-kilter", "99000999", 8);
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(std::memcmp(addresses[0].val, fixture_ble_host::addresses[0].val, 6) != 0);
    auto valid = fixture_ble_host::addresses[0];
    fixture_ble_host::addresses[0].val[0] ^= 0x80;
    NimBLEDevice::server.connect(0, 51);
    CHECK(fixture.connectionCount() == 0 && fixture_ble_host::peers.empty());
    fixture_ble_host::addresses[0] = valid;
    fixture.stop();

    // Default policy copies stock controllers. A second phone on a Kilter or
    // Tension board drops the first phone, whose undrained update and later
    // writes never reach the display, and the board keeps advertising. A
    // MoonBoard keeps every phone connected, as current Moon boxes do.
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    gym_fixture::QaSnapshot snapshot;
    NimBLEDevice::server.connect(0, 90);
    write(90, frame('T', {501}));
    CHECK(fixture.takeUpdate(update) && update.connectionHandle == 90);
    const auto firstPhoneGeneration = update.connectionGeneration;
    write(90, frame('T', {502}));
    NimBLEDevice::server.connect(0, 91);
    CHECK(fixture.connectionCount() == 1 && fixture_ble_host::peers.size() == 1 &&
          fixture_ble_host::peers.count(91) == 1);
    CHECK(!fixture.takeUpdate(update));
    write(90, frame('T', {503}));
    NimBLEConnInfo supersededDisconnect{90};
    NimBLEDevice::server.callbacks->onDisconnect(&NimBLEDevice::server, supersededDisconnect, 0);
    CHECK(fixture.connectionCount() == 1 && !fixture.takeUpdate(update));
    write(91, frame('T', {504}));
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 0 && update.commands[0].position == 504 &&
          update.connectionHandle == 91 && update.connectionGeneration > firstPhoneGeneration);
    fixtureBleTestMillis += 300;
    fixture.loop();
    CHECK(fixture.isAdvertising(0));
    NimBLEDevice::server.connect(1, 92);
    NimBLEDevice::server.connect(1, 93);
    CHECK(fixture.connectionCount() == 2 && fixture_ble_host::peers.count(92) == 0 &&
          fixture_ble_host::peers.count(91) == 1 && fixture_ble_host::peers.count(93) == 1);
    NimBLEDevice::server.disconnect(93);
    NimBLEDevice::server.connect(2, 94);
    NimBLEDevice::server.connect(2, 95);
    CHECK(fixture.connectionCount() == 3 && fixture_ble_host::peers.count(94) == 1 &&
          fixture_ble_host::peers.count(95) == 1);
    moon(94, "l#S10#");
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 2 && update.connectionHandle == 94);
    moon(95, "l#S20#");
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 2 && update.connectionHandle == 95);
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.runId == "" && snapshot.boards[0].handles.size() == 1 &&
          snapshot.boards[0].handles[0] == 91 && snapshot.boards[2].handles.size() == 2);
    CHECK(snapshot.boards[0].lastConnectionWins && snapshot.boards[1].lastConnectionWins &&
          !snapshot.boards[2].lastConnectionWins);
    fixture.stop();

    // Temporary QA policy starts only without existing clients.
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(!fixture.startQa("", error));
    CHECK(!fixture.startQa("bad run", error));
    NimBLEDevice::server.connect(0, 60);
    CHECK(!fixture.startQa("qa-run", error));
    NimBLEDevice::server.disconnect(60);
    CHECK(fixture.startQa("qa-run", error));
    CHECK(!fixture.startQa("other-run", error));
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.runId == "qa-run" && snapshot.leaseRemainingMs == 30000 &&
          snapshot.boards.size() == 3 && snapshot.ready);
    for (const auto& board : snapshot.boards)
        CHECK(board.latest.sequence == 0 && board.latest.commands.empty() && board.handles.empty() &&
              board.lastConnectionWins);
    CHECK(!fixture.snapshotQa("wrong-owner", snapshot, error));
    CHECK(!fixture.endQa("wrong-owner", error));
    CHECK(!fixture.dropQa("wrong-owner", "board-kilter", error));

    // Coordinator-only takeover coverage: a takeover reuses the old slot,
    // evicts only its own board, and invalidates the old pending update. The
    // real radio now has four connection slots. Synchronous
    // mock disconnects expose calls into NimBLE under the coordinator mutex.
    NimBLEDevice::server.connect(0, 61);
    NimBLEDevice::server.connect(1, 62);
    NimBLEDevice::server.connect(2, 63);
    write(61, frame('T', {201}));
    CHECK(fixture.snapshotQa("qa-run", snapshot, error));
    const auto oldGeneration = snapshot.boards[0].latest.connectionGeneration;
    CHECK(oldGeneration != 0 && snapshot.boards[0].latest.connectionHandle == 61);
    NimBLEDevice::server.connect(0, 64);
    CHECK(fixture.connectionCount() == 3 && fixture_ble_host::peers.size() == 3 &&
          fixture_ble_host::peers.count(61) == 0 && fixture_ble_host::peers.count(62) == 1 &&
          fixture_ble_host::peers.count(63) == 1);
    CHECK(!fixture.takeUpdate(update));
    write(61, frame('T', {202}));
    NimBLEConnInfo staleDisconnect{61};
    NimBLEDevice::server.callbacks->onDisconnect(&NimBLEDevice::server, staleDisconnect, 0);
    CHECK(fixture.connectionCount() == 3 && !fixture.takeUpdate(update));
    write(64, frame('T', {203}));
    CHECK(fixture.takeUpdate(update) && update.commands[0].position == 203 && update.connectionHandle == 64 &&
          update.connectionGeneration > oldGeneration);
    CHECK(fixture.snapshotQa("qa-run", snapshot, error) && snapshot.boards[0].writes == 2 &&
          snapshot.boards[0].updates == 2 && snapshot.boards[0].latest.commands[0].position == 203 &&
          snapshot.boards[0].handles.size() == 1 && snapshot.boards[0].handles[0] == 64);
    write(62, frame('T', {301}));
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 1 && update.commands[0].position == 301);

    // Partial packets and parsed-but-undrained updates cannot cross a dropped
    // transport generation. Handle reuse receives a fresh decoder/generation.
    auto partial = frame('T', {401});
    write(64, {partial.begin(), partial.begin() + 3});
    CHECK(!fixture.dropQa("qa-run", "missing-board", error));
    CHECK(fixture.dropQa("qa-run", "board-kilter", error));
    CHECK(fixture.connectionCount() == 2 && fixture_ble_host::peers.count(64) == 0);
    write(64, {partial.begin() + 3, partial.end()});
    CHECK(!fixture.takeUpdate(update));
    NimBLEDevice::server.connect(0, 64);
    write(64, {partial.begin() + 3, partial.end()});
    CHECK(!fixture.takeUpdate(update));
    write(64, frame('T', {402}));
    CHECK(fixture.snapshotQa("qa-run", snapshot, error));
    const auto reusedGeneration = snapshot.boards[0].latest.connectionGeneration;
    CHECK(reusedGeneration > oldGeneration && snapshot.boards[0].latest.commands[0].position == 402);
    CHECK(fixture.dropQa("qa-run", "board-kilter", error) && !fixture.takeUpdate(update));

    // Read-only status and foreign heartbeats cannot prolong a dead run. Owner
    // heartbeats renew it. Expiry drops nothing: MoonBoard links turn
    // concurrent again and Tension stays last-connection-wins.
    fixtureBleTestMillis += 29000;
    CHECK(fixture.renewQa("qa-run", error));
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.leaseRemainingMs == 30000);
    fixtureBleTestMillis += 29000;
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.leaseRemainingMs == 1000);
    CHECK(fixture.renewQa("", error));
    CHECK(!fixture.renewQa("wrong-owner", error));
    CHECK(!fixture.snapshotQa("wrong-owner", snapshot, error));
    fixtureBleTestMillis += 1000;
    fixture.loop();
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.runId == "" && snapshot.leaseRemainingMs == 0);
    CHECK(snapshot.boards[0].lastConnectionWins && snapshot.boards[1].lastConnectionWins &&
          !snapshot.boards[2].lastConnectionWins);
    CHECK(!fixture.endQa("qa-run", error) && !fixture.dropQa("qa-run", "board-tension", error));
    CHECK(fixture.connectionCount() == 2 && fixture_ble_host::peers.count(62) == 1 &&
          fixture_ble_host::peers.count(63) == 1);
    NimBLEDevice::server.connect(2, 65);
    CHECK(fixture.connectionCount() == 3 && fixture_ble_host::peers.count(63) == 1 &&
          fixture_ble_host::peers.count(65) == 1);
    NimBLEDevice::server.connect(1, 66);
    CHECK(fixture.connectionCount() == 3 && fixture_ble_host::peers.count(62) == 0 &&
          fixture_ble_host::peers.count(66) == 1);
    fixture.stop();

    // A QA run makes the MoonBoard last-connection-wins too; ending it gives
    // the MoonBoard concurrent links back, and Kilter never had them.
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.startQa("next-run", error));
    NimBLEDevice::server.connect(2, 70);
    NimBLEDevice::server.connect(2, 71);
    CHECK(fixture.connectionCount() == 1 && fixture_ble_host::peers.count(70) == 0);
    CHECK(fixture.snapshotQa("next-run", snapshot, error) && snapshot.boards[2].lastConnectionWins);
    CHECK(fixture.endQa("next-run", error));
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.boards[0].lastConnectionWins &&
          !snapshot.boards[2].lastConnectionWins);
    NimBLEDevice::server.connect(2, 72);
    CHECK(fixture.connectionCount() == 2 && fixture_ble_host::peers.count(71) == 1 &&
          fixture_ble_host::peers.count(72) == 1);
    NimBLEDevice::server.connect(0, 73);
    NimBLEDevice::server.connect(0, 74);
    CHECK(fixture.connectionCount() == 3 && fixture_ble_host::peers.count(73) == 0 &&
          fixture_ble_host::peers.count(74) == 1);
    fixture.stop();
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.startQa("reset-run", error));
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.runId == "");
    fixture.stop();
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.startQa("pending-stop", error));
    NimBLEDevice::server.connect(0, 80);
    fixture_ble_host::deferDisconnects = true;
    fixture.stop();
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.runId == "" && !snapshot.ready &&
          fixture.connectionCount() == 1);
    CHECK(!fixture.endQa("pending-stop", error));
    fixture_ble_host::deferDisconnects = false;
    NimBLEDevice::server.disconnect(80);
    CHECK(fixture.connectionCount() == 0);

    // Authentication-failure injection is an explicit, owner-scoped command
    // against one current generation. It never changes default connection policy.
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    gym_fixture::QaAuthDropResult authDrop;
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, 1, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.empty());
    CHECK(fixture.startQa("auth-run", error));
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, 1, authDrop, error));
    CHECK(!fixture.authDropQa("auth-run", "unknown", 110, 1, authDrop, error));
    CHECK(!fixture.authDropQa("auth-run", "board-moon", BLE_HS_CONN_HANDLE_NONE, 1, authDrop, error));
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, 0, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.empty());
    NimBLEDevice::server.connect(2, 110);
    NimBLEDevice::server.connect(1, 111);
    CHECK(fixture.snapshotQa("auth-run", snapshot, error));
    const auto moonIdentity = snapshot.boards[2].activeConnections[0];
    CHECK(moonIdentity.handle == 110 && moonIdentity.generation > 0 &&
          snapshot.boards[2].latest.connectionGeneration == 0);
    CHECK(!fixture.authDropQa("other-owner", "board-moon", 110, moonIdentity.generation, authDrop, error));
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 111, moonIdentity.generation, authDrop, error));
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, moonIdentity.generation + 1, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.empty());

    // Counts alone cannot identify a link if physical/logical routing diverges.
    fixture_ble_host::peers[110] = {fixture_ble_host::addresses[1]};
    fixture_ble_host::peers[111] = {fixture_ble_host::addresses[2]};
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, moonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.empty());
    fixture_ble_host::peers[110] = {fixture_ble_host::addresses[2]};
    fixture_ble_host::peers[111] = {fixture_ble_host::addresses[1]};

    // Acceptance is not an observed disconnect: retain the active identity
    // until its callback, but invalidate pending frames and suppress late writes.
    moon(110, "l#S10#");
    moon(110, "l#S");
    write(111, frame('T', {601}));
    CHECK(fixture.authDropQa("auth-run", "board-moon", 110, moonIdentity.generation, authDrop, error));
    CHECK(authDrop.attempted && authDrop.completed && authDrop.gapReturnCode == 0 &&
          fixture_ble_host::terminateCommands.size() == 1 && fixture_ble_host::terminateCommands[0].handle == 110 &&
          fixture_ble_host::terminateCommands[0].reason == 0x05);
    CHECK(fixture.connectionCount() == 2 && fixture_ble_host::peers.count(110) == 1 &&
          fixture_ble_host::peers.count(111) == 1);
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 1 && update.commands[0].position == 601);
    CHECK(!fixture.takeUpdate(update));
    moon(110, "20#");
    moon(110, "l#S30#");
    CHECK(!fixture.takeUpdate(update));
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, moonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.size() == 1);
    CHECK(fixture.snapshotQa("auth-run", snapshot, error) && snapshot.boards[2].latest.sequence > 0 &&
          snapshot.boards[2].activeConnections[0].generation == moonIdentity.generation);
    NimBLEDevice::server.disconnect(110);
    NimBLEDevice::server.connect(2, 110);
    CHECK(fixture.snapshotQa("auth-run", snapshot, error));
    auto currentMoonIdentity = snapshot.boards[2].activeConnections[0];
    CHECK(currentMoonIdentity.generation > moonIdentity.generation);
    fixture.loop();
    moon(110, "20#");
    CHECK(!fixture.takeUpdate(update));
    moon(110, "l#S40#");
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 2);
    CHECK(fixture_ble_host::terminateCommands.size() == 1);  // No automatic repeat.

    // A real GAP failure is preserved and leaves the live connection writable.
    fixture_ble_host::terminateReturnCode = BLE_HS_ENOTCONN;
    moon(110, "l#S50#");
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, currentMoonIdentity.generation, authDrop, error));
    CHECK(authDrop.attempted && authDrop.completed && authDrop.gapReturnCode == BLE_HS_ENOTCONN &&
          fixture_ble_host::terminateCommands.size() == 2);
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 2);
    moon(110, "l#S60#");
    CHECK(fixture.takeUpdate(update));
    fixture_ble_host::terminateReturnCode = 0;

    // The host event rechecks after handoff, even when the handle is reused.
    fixture_ble_host::beforeEvent = [&] {
        NimBLEDevice::server.disconnect(110);
        NimBLEDevice::server.connect(2, 110);
    };
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, currentMoonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.size() == 2);
    CHECK(fixture.snapshotQa("auth-run", snapshot, error));
    currentMoonIdentity = snapshot.boards[2].activeConnections[0];

    // A timed-out queued command is canceled before execution. Its late event
    // cannot fire or leave a semaphore token that completes the next command.
    fixture_ble_host::runEventsOnWait = false;
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, currentMoonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.size() == 2);
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, currentMoonIdentity.generation, authDrop, error));
    fixture_ble_host::runEvents();
    CHECK(fixture_ble_host::terminateCommands.size() == 2);
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 110, currentMoonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::eventQueue.pending.size() == 1);
    fixture_ble_host::runEvents();
    fixture_ble_host::runEventsOnWait = true;

    // Even during last-connection-wins handoff, two radio links are ambiguous.
    fixture_ble_host::deferDisconnects = true;
    NimBLEDevice::server.connect(2, 112);
    CHECK(fixture.snapshotQa("auth-run", snapshot, error));
    currentMoonIdentity = snapshot.boards[2].activeConnections[0];
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 112, currentMoonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.size() == 2);
    fixture_ble_host::deferDisconnects = false;
    NimBLEDevice::server.disconnect(110);

    // Lease expiry between USB acceptance and host execution revokes the fault.
    fixture_ble_host::beforeEvent = [&] { fixtureBleTestMillis += 30000; };
    CHECK(!fixture.authDropQa("auth-run", "board-moon", 112, currentMoonIdentity.generation, authDrop, error));
    CHECK(!authDrop.attempted && fixture_ble_host::terminateCommands.size() == 2);
    CHECK(fixture.snapshotQa("", snapshot, error) && snapshot.runId.isEmpty());
    fixture.stop();

    // The fixed reason works for another known board, without affecting peers.
    CHECK(fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.startQa("tension-auth", error));
    NimBLEDevice::server.connect(1, 120);
    CHECK(fixture.snapshotQa("tension-auth", snapshot, error));
    const auto tensionIdentity = snapshot.boards[1].activeConnections[0];
    CHECK(fixture.authDropQa("tension-auth", "board-tension", 120, tensionIdentity.generation, authDrop, error));
    CHECK(authDrop.completed && fixture_ble_host::terminateCommands.size() == 3 &&
          fixture_ble_host::terminateCommands.back().reason == 0x05);
    fixture.stop();
    // Four identities, multiple Quantum subscribers, one physical GATT database.
    auto quantumBoard = makeBoard("quantum", "board-quantum", "AABBCCDD0001", 9101);
    quantumBoard.object["advertisedName"] = "QB_AABBCCDD0001";
    quantumBoard.object["sizeId"] = 9202;
    manifest.object["boards"].array.push_back(quantumBoard);
    CHECK(!fixture.begin(JsonVariantConst(&manifest), error));
    CHECK(fixture.begin(JsonVariantConst(&manifest), error, {{}, {}, {}, {1, 258}}));
    CHECK(fixture.isAdvertising(3));
    CHECK(fixture.startQa("color", error));
    NimBLEDevice::server.connect(0, 151);
    NimBLEDevice::server.connect(3, 152);
    NimBLEDevice::server.connect(3, 153);
    NimBLEDevice::server.connect(3, 154);
    CHECK(fixture.connectionCount() == 4);
    CHECK(fixture.snapshotQa("color", snapshot, error) && !snapshot.boards[3].lastConnectionWins);
    auto* quantumService = NimBLEDevice::server.getServiceByUUID("fff0");
    auto* notify = quantumService->getCharacteristic("fff1");
    auto* commands = quantumService->getCharacteristic("fff2");
    auto* state = quantumService->getCharacteristic("fff4");
    auto* metadata = quantumService->getCharacteristic("fff5");
    CHECK(fixture_ble_host::serviceIds[3] == "fff0");
    // The same gym and serial retain the original QB identity and receive a
    // different address in QBB, keeping the two GATT property caches separate.
    const std::array expectedLegacyAddresses{addressFor("|production-qa-gym|board-kilter|99000999"),
                                             addressFor("|production-qa-gym|board-tension|99000002"),
                                             addressFor("|production-qa-gym|board-moon|99000003")};
    for (size_t index = 0; index < expectedLegacyAddresses.size(); ++index)
        CHECK(std::memcmp(expectedLegacyAddresses[index].data(), fixture_ble_host::addresses[index].val, 6) == 0);
#ifdef GYM_FIXTURE_QUANTUM_QBB
    CHECK(fixture_ble_host::names[3] == "QBB_AABBCCDD0001" && commands->properties == NIMBLE_PROPERTY::WRITE_NR);
    const auto expectedQuantumAddress = addressFor("|production-qa-gym|board-quantum|AABBCCDD0001|qbb");
#else
    CHECK(fixture_ble_host::names[3] == "QB_AABBCCDD0001" && commands->properties == NIMBLE_PROPERTY::WRITE);
    const auto expectedQuantumAddress = addressFor("|production-qa-gym|board-quantum|AABBCCDD0001");
#endif
    CHECK(std::memcmp(expectedQuantumAddress.data(), fixture_ble_host::addresses[3].val, 6) == 0);
    fixture_ble_host::mtu = 23;
    CHECK(metadata->read(152).empty());
    fixture_ble_host::mtu = 42;
    CHECK(metadata->read(152).empty());
    fixture_ble_host::mtu = 247;
    const auto description = metadata->read(152);
    CHECK(description.size() == 41 && description[34] == 4 && description[36] == 15 && description[38] == 12);
    CHECK(metadata->read(151).empty());
    notify->subscribe(151);
    notify->subscribe(152);
    notify->subscribe(153);
    const quantum::Bytes green{0x01, 0x41, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99,
                               0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0xff, 0xee, 0xdd, 0xcc, 0xbb, 0xaa,
                               0x99, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11, 0x00, 0x00, 0xff,
                               0x00, 0x00, 0x3c, 0x80, 0x04, 0x00, 0x01, 0x01, 0x02, 0x6e, 0xea};
    commands->write(151, green);
    write(152, frame('T', {45}));
    CHECK(!fixture.takeUpdate(update) && notify->notifications.empty());
    commands->write(152, green);
    CHECK(fixture.takeUpdate(update) && update.boardIndex == 3 && update.connectionHandle == 152 &&
          update.layerColors == std::vector<uint32_t>{0xff00} && update.layerDiodes[0][1] == 258 &&
          update.commands.size() == 2 && update.commands[1].g == 255 && update.commands[1].position == 258);
    CHECK(notify->notifications.size() == 2 && notify->notifications.at(152) == notify->notifications.at(153));
    commands->write(153, {1, 0x47, 0, 0xf0, 0x13});
    CHECK(state->read(153).size() == 41 && state->read(153) == notify->notifications.at(153).back());
    CHECK(state->read(151).empty());
    commands->write(153, green);
    CHECK(!fixture.takeUpdate(update) && notify->notifications.at(152).size() == 1 &&
          notify->notifications.at(153).size() == 3 && notify->notifications.at(153).back()[2] == 8);
    fixture_ble_host::mtu = 64;
    CHECK(metadata->read(153).empty());
    commands->write(153, {1, 0x45, 0, 1, 0, 0, 0xc5, 0x9d});
    CHECK(!fixture.takeUpdate(update) && notify->notifications.at(153).back()[2] == 1);
    fixture_ble_host::mtu = 247;
    CHECK(state->read(153).size() == 41);
    NimBLEDevice::server.disconnect(152);
    NimBLEDevice::server.connect(3, 152);
    CHECK(state->read(152).size() == 41);
    fixtureBleTestMillis += 60000;
    fixture.loop();
    fixture_ble_host::runEvents();
    CHECK(fixture.takeUpdate(update) && update.commands.empty() && update.layerColors.empty() &&
          update.connectionHandle == BLE_HS_CONN_HANDLE_NONE);
    CHECK(notify->notifications.at(152).size() == 1 && notify->notifications.at(153).back().size() == 4);
    CHECK(state->read(153).size() == 4);
    // Removing by user or route frees the colour immediately on both phones.
    notify->subscribe(152);
    const quantum::Bytes removeUser{1,    0x43, 0xff, 0xee, 0xdd, 0xcc, 0xbb, 0xaa, 0x99, 0x88,
                                    0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11, 0,    0x6b, 8};
    const quantum::Bytes removeRoute{1,    0x42, 0,    0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77,
                                     0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x8b, 0x19};
    for (const auto& removal : {removeUser, removeRoute}) {
        commands->write(152, green);
        CHECK(fixture.takeUpdate(update) && update.layerColors.size() == 1);
        notify->notifications.clear();
        commands->write(152, removal);
        CHECK(fixture.takeUpdate(update) && update.layerColors.empty());
        CHECK(notify->notifications.size() == 2 && notify->notifications.at(152) == notify->notifications.at(153));
        const auto& frames = notify->notifications.at(153);
        CHECK(frames.size() == 2 && frames[0][1] == 0x43);
        CHECK((frames[1] == quantum::Bytes{1, 0x47, 0, 0}));
    }
    // A committed roster survives either fault before the display drains it.
    NimBLEDevice::server.disconnect(151);
    NimBLEDevice::server.disconnect(152);
    NimBLEDevice::server.disconnect(153);
    NimBLEDevice::server.disconnect(154);
    CHECK(fixture.startQa("color-drop", error));
    NimBLEDevice::server.connect(3, 155);
    CHECK(fixture.snapshotQa("color-drop", snapshot, error));
    commands->write(155, green);
    CHECK(fixture.authDropQa("color-drop", "board-quantum", 155, snapshot.boards[3].activeConnections[0].generation,
                             authDrop, error));
    CHECK(fixture.takeUpdate(update) && update.commands.size() == 2);
    NimBLEDevice::server.disconnect(155);
    NimBLEDevice::server.connect(3, 156);
    commands->write(156, {1, 0x45, 0, 1, 0, 0, 0xc5, 0x9d});
    CHECK(fixture.dropQa("color-drop", "board-quantum", error));
    CHECK(fixture.takeUpdate(update) && update.commands.empty());
    fixture.stop();
    std::printf("Fixture BLE: %u checks passed\n", checks);
}
