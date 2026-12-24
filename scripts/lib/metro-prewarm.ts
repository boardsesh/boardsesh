import { LOG, METRO_PORT, runCapture, sleepSeconds } from './metro-dev-server';

/**
 * How long one request may take. Giving up early costs more than it saves: the
 * hosted macOS runners have needed over 30 s for the manifest and over 5 min for
 * a cold bundle, and the next attempt then waits behind the same work.
 */
const MANIFEST_SECONDS = 120;
const BUNDLE_SECONDS = 900;
/** No new attempt after this. A bundle that is still building may finish. */
const PREWARM_BUDGET_MS = 25 * 60 * 1000;

/**
 * Compile the JS bundle the dev-client will request, so its load in Maestro is a
 * Metro transform-cache hit instead of a cold bundle (3900+ modules, ~100s+ on a
 * fresh CI runner with no on-disk Metro cache) on the auth-screen wait's critical
 * path — which has timed out there. We fetch the manifest the dev-client would
 * and request its exact launchAsset URL (same hermes/bytecode transform params),
 * so Metro caches the right variant. Best-effort: a miss just falls back to
 * Maestro cold-loading the bundle (its wait is generous).
 */
export function prewarmMetroBundle(platform: 'ios' | 'android' = 'ios', metroPort = METRO_PORT): boolean {
  // This is load-bearing for reach-home: the dev-client requests this exact bundle
  // on launch, and if it isn't already cached the cold build (30s+, 4600+ modules)
  // overruns the dev-client's load timeout — the app then shows the "Searching for
  // development servers" launcher / "Failed to load app" error and never reaches
  // home. So retry until the bundle actually caches (the manifest can 404 for a beat
  // right after Metro starts, and a build can transiently 500). Idempotent: once
  // Metro has built + cached the bundle, later requests are instant hits.
  console.log(`${LOG} Pre-warming the Metro bundle...`);
  const startedAt = Date.now();
  for (let attempt = 1; attempt <= 6 && Date.now() - startedAt < PREWARM_BUDGET_MS; attempt += 1) {
    const manifest = runCapture('curl', [
      '-fsS',
      '--max-time',
      String(MANIFEST_SECONDS),
      `http://localhost:${metroPort}/`,
      '-H',
      `expo-platform: ${platform}`,
      '-H',
      'Accept: application/expo+json,application/json',
    ]);
    let bundleUrl: string | undefined;
    let problem = `manifest: ${manifest.stderr.trim() || 'no launchAsset URL'}`;
    if (manifest.status === 0) {
      try {
        bundleUrl = (JSON.parse(manifest.stdout) as { launchAsset?: { url?: string } }).launchAsset?.url;
      } catch {
        // Non-JSON manifest — retry.
      }
    }
    if (bundleUrl) {
      const warmed = runCapture('curl', ['-fsS', '-o', '/dev/null', '--max-time', String(BUNDLE_SECONDS), bundleUrl]);
      if (warmed.status === 0) {
        console.log(`${LOG} Metro bundle pre-warmed (attempt ${attempt}).`);
        return true;
      }
      problem = `bundle: ${warmed.stderr.trim()}`;
    }
    console.log(`${LOG} Metro not ready to serve the bundle yet (attempt ${attempt}/6, ${problem}); retrying...`);
    sleepSeconds(5);
  }
  console.warn(
    `${LOG} Metro pre-warm did not succeed after retries; the app will cold-load the bundle and reach-home may fail.`,
  );
  return false;
}
