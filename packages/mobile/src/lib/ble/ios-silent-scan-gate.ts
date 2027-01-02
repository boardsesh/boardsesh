/**
 * Fallback, off: turn it on if opening the app with Bluetooth off shows iOS's
 * "Turn On Bluetooth" alert because of the scan on app open.
 *
 * On, that scan runs on iOS only once something else has created the ble-plx
 * manager in this process (a board picker scan, a rest timer, a Quantum or WLED
 * connect), so it never creates one itself. The price: after a cold start it
 * stays silent until one of those has run. Android has no such alert.
 *
 * Its own file so a test can turn it on. Why it may be needed:
 * docs/product/gym-arrival.md, "What only a real phone can show".
 */
export const IOS_SILENT_SCAN_NEEDS_EXISTING_MANAGER: boolean = false;
