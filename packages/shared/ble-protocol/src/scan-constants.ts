// BLE scan timing constants, shared across the web and mobile adapters (and
// their tests) so the two platforms can't drift apart. Pure values — no React,
// no platform APIs.

// A foreground reconnect can auto-select the saved serial or device ID
// during this window. Nearby controllers are listed throughout, and a row
// press ends auto-selection immediately. A background Android notification
// connect has no visible list and can auto-select until the scan ends.
//
// A 4 s window missed Aurora boxes that take longer to re-advertise after
// link loss (#3609). Keep this shorter than the overall scan.
export const SERIAL_RECONNECT_GRACE_MS = 10_000;

// Stop scanning to avoid indefinite battery drain. The list remains usable.
export const SCAN_TIMEOUT_MS = 30_000;
