#include <cstdio>
#include <quantum_protocol.h>
#include <string>
#include <unity.h>

using quantum::Bytes;
using quantum::Controller;

void setUp() {}
void tearDown() {}

namespace {
// Fixed vectors from @boardsesh/quantum-ble-protocol. Generate extra valid
// checksums below so malformed payloads exercise more than CRC validation.
const Bytes green{0x01, 0x41, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd,
                  0xee, 0xff, 0xff, 0xee, 0xdd, 0xcc, 0xbb, 0xaa, 0x99, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22,
                  0x11, 0x00, 0x00, 0xff, 0x00, 0x00, 0x3c, 0x80, 0x04, 0x00, 0x01, 0x01, 0x02, 0x6e, 0xea};

quantum::Reply send(Controller& board, const Bytes& frame, uint32_t nowMs = 0) {
    return board.write(frame.data(), frame.size(), nowMs);
}

Bytes checksum(Bytes body) {
    uint16_t crc = 0xffff;
    for (auto byte : body) {
        crc ^= byte;
        for (int bit = 0; bit < 8; ++bit)
            crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
    body.push_back(crc >> 8);
    body.push_back(crc & 0xff);
    return body;
}

Bytes activation(uint8_t route, uint8_t user, uint8_t color, uint8_t diode) {
    Bytes body(43);
    body[0] = 1;
    body[1] = 0x41;
    body[17] = route;
    body[33] = user;
    body[36] = color;
    body[37] = body[38] = 0xff;
    body[40] = 2;
    body[42] = diode;
    return body;
}

void metadata_matches_codec() {
    const uint8_t columns[] = {15, 12, 8, 8, 15};
    for (uint8_t model = 0; model <= 4; ++model) {
        auto description = quantum::metadata(model);
        TEST_ASSERT_EQUAL(41, description.size());
        TEST_ASSERT_EQUAL(model, description[34]);
        TEST_ASSERT_EQUAL(0, description[35]);
        TEST_ASSERT_EQUAL(columns[model], description[36]);
        TEST_ASSERT_EQUAL(0, description[37]);
        TEST_ASSERT_EQUAL(model == 0 ? 15 : 12, description[38]);
    }
}

void activation_and_expiry_across_rollover() {
    Controller board;
    board.setValidDiodes({258, 1, 2});
    constexpr uint32_t start = UINT32_MAX - 15000;
    auto activated = send(board, green, start);
    TEST_ASSERT_TRUE(activated.changed);
    TEST_ASSERT_EQUAL(41, activated.bytes.size());
    TEST_ASSERT_EQUAL(0x41, activated.bytes[1]);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(green.data() + 2, activated.bytes.data() + 4, 32);
    TEST_ASSERT_EQUAL(258, board.layers().front().diodes.back());
    auto snapshot = send(board, {1, 0x47, 0, 0xf0, 0x13}, start + 1001);
    TEST_ASSERT_FALSE(snapshot.changed);
    TEST_ASSERT_TRUE(snapshot.bytes == board.roster(start + 1001));
    TEST_ASSERT_EQUAL(0x47, snapshot.bytes[1]);
    TEST_ASSERT_EQUAL(59, snapshot.bytes[37]);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(green.data() + 34, snapshot.bytes.data() + 38, 3);
    TEST_ASSERT_TRUE(send(board, checksum(activation(2, 2, 2, 2)), start + 2000).changed);
    TEST_ASSERT_FALSE(board.expire(start + 59999).changed);
    TEST_ASSERT_EQUAL(1, board.roster(start + 60000)[2]);
    auto expiry = board.expire(start + 60000);
    TEST_ASSERT_TRUE(expiry.changed);
    TEST_ASSERT_EQUAL(1, expiry.bytes[2]);
    TEST_ASSERT_EQUAL(2, expiry.bytes[40]);
    TEST_ASSERT_FALSE(board.expire(start + 70000000).changed);
}

void simultaneous_layers_and_scoped_replacement() {
    Controller board;
    board.setValidDiodes({1, 2, 3, 4, 5});
    TEST_ASSERT_TRUE(send(board, checksum(activation(1, 1, 1, 1))).changed);
    const auto first = board.roster(0);
    const auto conflict = [&](Bytes body, uint8_t expected) {
        auto reply = send(board, checksum(body));
        TEST_ASSERT_TRUE(reply.rejected);
        TEST_ASSERT_FALSE(reply.changed);
        TEST_ASSERT_TRUE((reply.bytes == Bytes{1, 0xc1, expected}));
        TEST_ASSERT_TRUE(first == board.roster(0));
    };
    conflict(activation(1, 2, 2, 2), 5);
    conflict(activation(2, 2, 2, 1), 6);
    conflict(activation(2, 2, 1, 2), 7);
    conflict(activation(2, 1, 2, 2), 8);
    conflict(activation(2, 2, 2, 6), 11);
    for (uint8_t index = 2; index <= 4; index++)
        TEST_ASSERT_TRUE(send(board, checksum(activation(index, index, index, index))).changed);
    TEST_ASSERT_EQUAL(152, board.roster(0).size());
    TEST_ASSERT_TRUE((send(board, checksum(activation(5, 5, 5, 5))).bytes == Bytes{1, 0xc1, 9}));
    Bytes removeUser(20);
    removeUser[0] = 1;
    removeUser[1] = 0x43;
    removeUser[17] = 1;
    removeUser[18] = 0xfc;
    removeUser[19] = 0x20;
    auto removed = send(board, removeUser);
    TEST_ASSERT_EQUAL(21, removed.bytes.size());
    TEST_ASSERT_EQUAL_UINT8_ARRAY(removeUser.data(), removed.bytes.data(), 18);
    TEST_ASSERT_FALSE(send(board, removeUser).changed);
    auto replacement = activation(5, 1, 1, 5);
    replacement[1] = 0x44;
    auto swipe = send(board, checksum(replacement));
    TEST_ASSERT_EQUAL(0x44, swipe.bytes[1]);
    TEST_ASSERT_EQUAL(4, board.layers().size());
    TEST_ASSERT_EQUAL(2, board.layers().front().user.back());
    TEST_ASSERT_EQUAL(5, board.layers().back().route.back());
    removeUser[1] = 0x42;
    removeUser[17] = 2;
    removeUser[18] = 0x6d;
    removeUser[19] = 0x31;
    TEST_ASSERT_TRUE(send(board, removeUser).changed);
    TEST_ASSERT_EQUAL(3, board.layers().size());
    TEST_ASSERT_EQUAL(3, board.layers().front().user.back());
}

void malformed_frames_do_not_change_the_board() {
    Controller board;
    std::vector<uint16_t> valid;
    for (unsigned index = 0; index < 100; ++index)
        valid.push_back(index);
    board.setValidDiodes(valid);
    for (size_t size = 0; size < green.size(); ++size)
        TEST_ASSERT_TRUE(board.write(green.data(), size, 0).rejected);
    Bytes corrupt = green;
    corrupt[10] ^= 1;
    TEST_ASSERT_TRUE(send(board, corrupt).rejected);
    TEST_ASSERT_TRUE(send(board, checksum({1, 0x45, 0, 2, 0, 0})).rejected);
    TEST_ASSERT_TRUE(send(board, checksum({1, 0x47, 1})).rejected);
    TEST_ASSERT_TRUE(send(board, checksum(activation(1, 0, 1, 1))).rejected);
    auto body = activation(1, 1, 1, 0);
    body[40] = 4;
    TEST_ASSERT_TRUE(send(board, checksum(body)).rejected);
    body.insert(body.end(), {0, 0});
    TEST_ASSERT_TRUE(send(board, checksum(body)).rejected);
    body.resize(41);
    for (int index = 0; index < 93; ++index) {
        body.push_back(0);
        body.push_back(index);
    }
    body[40] = 186;
    TEST_ASSERT_TRUE(send(board, checksum(body)).rejected);
    TEST_ASSERT_TRUE(board.layers().empty());
    body.resize(41 + 184);
    body[40] = 184;
    TEST_ASSERT_TRUE(send(board, checksum(body)).changed);
    TEST_ASSERT_EQUAL(92, board.layers().front().diodes.size());
}

void all_on_and_clear() {
    Controller board;
    board.setValidDiodes({1, 258});
    const Bytes white{1, 0x64, 0xff, 0xff, 0xff, 0, 2, 0x15, 0x96};
    TEST_ASSERT_TRUE(send(board, white).changed);
    TEST_ASSERT_TRUE(board.wallLit());
    TEST_ASSERT_EQUAL_HEX32(0xffffff, board.wallColor());
    TEST_ASSERT_TRUE((send(board, green).bytes == Bytes{1, 0xc1, 10}));
    TEST_ASSERT_TRUE(board.expire(2000).changed);
    TEST_ASSERT_FALSE(board.wallLit());
    TEST_ASSERT_TRUE(send(board, green, 2000).changed);
    TEST_ASSERT_TRUE(send(board, white, 2000).rejected);
    TEST_ASSERT_TRUE(send(board, {1, 0x45, 0, 1, 0, 0, 0xc5, 0x9d}, 2000).changed);
    TEST_ASSERT_TRUE(board.layers().empty());
}
}  // namespace

int main(int argc, char** argv) {
    // roundtrip.mjs passes complete hex-encoded commands from the app codec.
    if (argc > 1) {
        Controller board;
        board.setValidDiodes({1, 2, 3, 4});
        for (int index = 1; index < argc; ++index) {
            std::string hex(argv[index]);
            Bytes frame;
            for (size_t offset = 0; offset < hex.size(); offset += 2)
                frame.push_back(std::stoul(hex.substr(offset, 2), nullptr, 16));
            for (auto byte : send(board, frame).bytes)
                std::printf("%02x", static_cast<unsigned>(byte));
            std::puts("");
        }
        return 0;
    }

    UNITY_BEGIN();
    RUN_TEST(metadata_matches_codec);
    RUN_TEST(activation_and_expiry_across_rollover);
    RUN_TEST(simultaneous_layers_and_scoped_replacement);
    RUN_TEST(malformed_frames_do_not_change_the_board);
    RUN_TEST(all_on_and_clear);
    return UNITY_END();
}
