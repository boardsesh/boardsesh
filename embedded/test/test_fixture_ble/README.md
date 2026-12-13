# Gym fixture native tests

Run the BLE, button, cache, client, preview geometry, and USB output suites from the repository root:

```sh
vp exec node embedded/scripts/test-fixture.mjs
vp exec node embedded/scripts/test-fixture.mjs --sanitize
```

The runner requires a C/C++17 compiler and Unity from the existing native PlatformIO environment. If Unity is missing, install it without changing project configuration: `vp exec pio pkg install -d embedded/test -e native --library throwtheswitch/Unity@2.6.0 --no-save`. `CC` and `CXX` select alternative compiler executables. Sanitizers are optional and supported by current GCC and Clang on Linux and macOS. All build outputs live in a temporary directory.

The BLE suite compiles the production `gym/ble.h` coordinator and production Aurora, MoonBoard and Quantum parsers. It exercises independent local-address routing, fragmented and interleaved payloads, malformed packets, bounded multipart buffering, empty clears, update ordering, 12/18-row MoonBoard geometry, Mini flags, address stability, host recovery, and explicit shutdown. The default connection policy tests copy stock controllers: a second phone on a Kilter or Tension board drops the first, the dropped phone's undrained update and later writes never reach the display, and the board keeps advertising; a MoonBoard keeps several phones connected, as current Moon boxes do. The temporary QA policy tests cover run ownership, heartbeat expiry, last-connection-wins on Kilter, Tension and MoonBoard, stale callbacks, retained complete payload evidence, partial-frame invalidation, handle reuse, and the MoonBoard's return to concurrent connections when a run ends or expires. Status snapshots report each board's current policy, which USB status prints per board. A failing assertion exits unsuccessfully; this suite does not rely on PlatformIO parsing a mocked Unity summary.

The Quantum suite checks the binary codec, four active colour layers, conflicts and expiry. The BLE mock exercises four identities and four concurrent links, including simultaneous Quantum subscribers during a QA lease. It checks per-board reads, writes and notification isolation, roster readback, display colours, handle reuse and timed removal. Confirm the four simultaneous advertisements and four radio slots separately on the ESP32-S3. A full radio has no spare slot for a takeover.

The USB output suite checks raw-span framing, maximum-size output, pre-emission bounds and short-write failure handling. Its deferred-enqueue counterexample shows why a caller-held stdout lock cannot protect bytes later drained by HWCDC's ISR from an independent IDF USB console writer. The gym target instead compiles NimBLE C++/host logs out using their respective NONE levels (0/5). Verify the built NimBLE server object contains no MTU/subscription diagnostic formats, then use physical connect traces to validate deployed behavior. Exceptional console output still fails the strict host parser.

Local mocks replace the radio, clock, JSON views, mutex, and hardware identity. The hash stub is a deterministic test mixer: these tests verify the inputs to address derivation, not SHA-256's implementation. Production firmware uses the ESP32 SDK's mbedTLS. No USB device, Bluetooth adapter, network service, or filesystem outside temporary build outputs is accessed.
