import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Platform, View, StyleSheet, type ColorValue } from 'react-native';
import { Image } from 'expo-image';
import type { ImageErrorEventData } from 'expo-image';
import { useIsAppBackgrounded } from '../lib/app-visibility';
import { useBoardArtVisible } from './board-art-visibility-context';
import { noteBoardArtInMemory } from '../lib/board-render/warm-board-art-memory';
import { backgroundImageUri } from '../lib/board-art-uri';

type LayeredClimbImageProps = {
  overlayUri: string | null;
  /** Live drawing in the same mirrored/layered stack; ready means presented. */
  liveOverlay?: { node: ReactNode; identity: string; displayed: boolean };
  /**
   * Generation + per-consumer attempt identity. React's key must change when a
   * missing overlay is regenerated at the same URI: Android expo-image does not
   * reliably reload that case from recyclingKey alone.
   */
  overlayLoadKey?: string | null;
  onOverlayLoad?: (loadKey: string | null) => void;
  onOverlayDisplay?: (loadKey: string | null) => void;
  /** Every current background and overlay has received native onDisplay. */
  onArtDisplayed?: (loadKey: string | null) => void;
  onArtError?: (error: unknown) => void;
  /** Whether this exact mounted stack has displayed every required native layer. */
  onArtReadinessChange?: (ready: boolean) => void;
  /** False only for an empty climb or an explicitly unavailable holds overlay. */
  overlayRequired?: boolean;
  /** Keep only this identity's displayed holds until its replacement displays. */
  retainDisplayedOverlayFor?: string;
  displayIdentity?: string;
  onOverlayError?: (event: ImageErrorEventData, loadKey: string | null) => void;
  /**
   * Report whether an overlay `<Image>` is MOUNTED: its load key while one is,
   * `null` the moment there is none.
   *
   * This component renders no image at all while hidden (see `hidden` below), so
   * `overlayUri` being set is not the same question as "something is on screen
   * that can call `onLoad`". Anything waiting on a paint has to key off this,
   * not off the URI.
   */
  onOverlayMounted?: (mountedLoadKey: string | null) => void;
  backgroundPaths: string[];
  /**
   * A solid colour painted under the background images. For a background that
   * is transparent by design — a spray wall's "Holds only" look is cut-out
   * holds on nothing — so one image reads right on the light and the dark
   * field. Left out, nothing is painted, as before.
   */
  baseColor?: string;
  /**
   * Number of background layers the cache couldn't resolve. Each missing
   * layer is rendered as a visible neutral-gray block so the bug is
   * reportable instead of invisibly-broken. Per the no-network rule we
   * never fall back to a server.
   */
  missingBackgroundCount?: number;
  mirrored?: boolean;
  /**
   * Darken the board photo (a scrim drawn between the background images and
   * the holds overlay) so the unlit physical holds recede and the lit
   * overlay pops. The list thumbnail sets this at small sizes; the
   * full-size play view leaves it off so the real board photo stays bright.
   * View-layer only — not baked into the cached PNG, so no cache-key impact.
   */
  dimBackground?: boolean;
  /**
   * The board photo's opacity under the holds overlay, 0–1. A playlist cover
   * draws its unlit holds at 0.4 so the lit climb stands out on its gradient;
   * every other surface leaves it unset and the photo draws at full strength.
   * View-layer only — not baked into the cached PNG, so no cache-key impact.
   */
  backgroundOpacity?: number;
  /**
   * Drop the holds overlay's 150ms cross-fade for this render. The play-drawer
   * carousel sets this while committing a swipe: the incoming climb's overlay is
   * already a memory-cache hit (the peek painted it during the drag), so an instant
   * swap lands the new holds on the very next frame instead of fading them up —
   * which on Android was the visible end-of-swipe flash at centre.
   */
  suppressOverlayTransition?: boolean;
  recyclingKey?: string;
  /**
   * Keep the board photo hidden until the holds overlay has painted, so the two
   * arrive together instead of "bare board, then the holds flash in".
   *
   * - `'each-climb'` re-hides whenever `recyclingKey` changes. For a recycled
   *   list row, where every climb change is a different picture.
   * - `'first-paint'` hides only until the first overlay this instance paints.
   *   For the play board: a swipe to the next climb must keep the photo up.
   *
   * Leave it unset when the overlay is already rendered (the hook's
   * `overlayImmediate`) or cannot come at all (no frames, no renderer): there is
   * nothing to wait for. If no overlay paints within `OVERLAY_REVEAL_TIMEOUT_MS`
   * the photo is shown anyway, so a failed render still looks like a board.
   */
  revealWithOverlay?: 'each-climb' | 'first-paint';
  /** Solid block drawn in place of the stack while `revealWithOverlay` holds it back. */
  revealPlaceholderColor?: ColorValue;
  /**
   * testID for the holds-overlay layer. Only rendered once the async overlay PNG
   * is ready, so screenshot/e2e flows can anchor on "the lit climb has rendered"
   * (the full-size play view sets this; thumbnails leave it unset).
   */
  overlayTestID?: string;
  /** Capture identity exposed only after every current image has displayed. */
  paintedTestID?: string;
  paintedExtraTestID?: string;
  /**
   * Opt into keeping the last overlay that actually painted mounted underneath
   * while the next one renders, by passing the identity of the board it belongs
   * to. Undefined (the default) retains nothing.
   *
   * `overlayUri` goes null the instant the cache key moves — the guard that
   * stops a recycled list row showing the previous climb's holds. On a surface
   * that re-renders on every tap (the create editor) that guard would blank
   * every painted hold for the length of a render. Retaining the last frame
   * bridges the gap; the cross-fade is forced off while it is on, because a
   * hold you just erased would otherwise linger at full opacity underneath the
   * fading-in replacement.
   *
   * The identity is carried by this prop rather than a separate one so the two
   * cannot be set apart: a retained frame with no identity would survive a board
   * change and paint the old wall's holds over the new one.
   */
  retainPreviousOverlayFor?: string;
  /**
   * Drawn above the board photo and BELOW the holds overlay. For anything that
   * has to sit on the wall rather than on the climb — a heatmap — where
   * rendering it as a sibling of this component would put it over the lit holds
   * instead.
   */
  underOverlay?: ReactNode;
  /**
   * Drawn ABOVE the holds overlay, for marks the overlay must not wash: the
   * MoonBoard grid labels, which the dark-mode veil faded to 2.25:1 when they sat
   * in the background stack (issue #6234). Pointer-transparent, held back with
   * the rest of the stack while `revealWithOverlay` waits, and kept out of the
   * paint bookkeeping (`onArtDisplayed`, `paintedTestID`): it is decoration, not
   * the climb.
   */
  aboveOverlay?: ReactNode;
  /**
   * Drawn in place of the overlay while no overlay has ever painted — i.e. when
   * the native renderer is missing entirely (Expo Go, a binary that predates it)
   * and `overlayUri` would stay null forever. Lets a surface that MUST show its
   * holds degrade to a JS-drawn layer instead of showing none.
   */
  emptyOverlayFallback?: ReactNode;
};

/**
 * How long `revealWithOverlay` waits for the holds before showing the photo on
 * its own. A thumbnail render plus decode is well under 150ms on a 2021 phone,
 * so this only ever fires for a render that failed or is stuck in a long queue.
 */
const OVERLAY_REVEAL_TIMEOUT_MS = 600;

type NativeImageToken = { displayed: boolean };

type NativeImageLayerProps = ComponentProps<typeof Image> & {
  nativeDisplayIdentity: string;
  onNativeMounted: (identity: string, token: NativeImageToken) => () => void;
  onNativeDisplayed: (identity: string, token: NativeImageToken) => boolean;
};

/** A token belongs to this mounted native image, not to a cached path or capture label. */
const NativeImageLayer = React.memo(function NativeImageLayer({
  nativeDisplayIdentity,
  onNativeMounted,
  onNativeDisplayed,
  onDisplay,
  ...imageProps
}: NativeImageLayerProps) {
  // A layout-effect replay retains this native Image. Its display event does
  // not repeat, so keep the displayed bit with the instance's exact token.
  // A ref also survives Fast Refresh invalidating memo caches.
  const tokenRef = useRef({ identity: nativeDisplayIdentity, token: { displayed: false } });
  if (tokenRef.current.identity !== nativeDisplayIdentity) {
    tokenRef.current = { identity: nativeDisplayIdentity, token: { displayed: false } };
  }
  const { token } = tokenRef.current;
  useLayoutEffect(() => onNativeMounted(nativeDisplayIdentity, token), [nativeDisplayIdentity, onNativeMounted, token]);
  return (
    <Image
      {...imageProps}
      onDisplay={() => {
        if (onNativeDisplayed(nativeDisplayIdentity, token)) {
          onDisplay?.();
        }
      }}
    />
  );
});

/**
 * The shared 2-layer climb image stack used by both the list thumbnail
 * and the full-size play-view renderer. Bundled board background images
 * render synchronously underneath; the holds-only overlay PNG (from the
 * Rust renderer) fades in on top once available. Both layers use
 * contentFit="contain" so the native-resolution overlay scales cleanly
 * to whatever box the parent provides.
 *
 * This component assumes the parent provides positioning + sizing — it
 * fills its parent via absolute layers. Mirror flips the entire stack
 * together so a single cached overlay PNG serves both orientations.
 */
const LayeredClimbImage = React.memo(function LayeredClimbImage({
  overlayUri,
  overlayLoadKey,
  liveOverlay,
  onOverlayLoad,
  onOverlayDisplay,
  onArtDisplayed,
  onArtError,
  onArtReadinessChange,
  overlayRequired = true,
  retainDisplayedOverlayFor,
  displayIdentity,
  onOverlayError,
  onOverlayMounted,
  backgroundPaths,
  baseColor,
  missingBackgroundCount = 0,
  mirrored,
  dimBackground,
  backgroundOpacity,
  suppressOverlayTransition,
  recyclingKey,
  revealWithOverlay,
  revealPlaceholderColor,
  overlayTestID,
  paintedTestID,
  paintedExtraTestID,
  retainPreviousOverlayFor,
  underOverlay,
  aboveOverlay,
  emptyOverlayFallback,
}: LayeredClimbImageProps) {
  const shouldShowEmptyFallback = backgroundPaths.length === 0 && missingBackgroundCount === 0;
  // Only relevant when overlayTestID is set (the play-drawer board): expose the
  // testID anchor on a marker that mounts AFTER the overlay image has actually
  // painted, not when the <Image> first mounts. expo-image reports "visible" to
  // Maestro the moment it's in the tree (even with a cached source, before the
  // pixels land), so anchoring on the raw <Image> let a screenshot fire on a
  // blank drawer. Gating on onDisplay makes the anchor mean "the lit board is on
  // screen".
  const [paintedOverlayIdentity, setPaintedOverlayIdentity] = useState<string | null>(null);
  const [paintedAttempt, setPaintedAttempt] = useState<{ identity: string } | null>(null);
  // Drop the decoded board-art bitmaps whenever this surface is hidden: render an
  // empty stack so expo-image releases their GPU textures + native-heap bitmaps
  // (the views stay mounted, so without this they pin ~100 MB+ that raises the OS
  // kill risk). Two hidden cases, both re-decoding from disk in tens of ms when
  // shown again: the app is backgrounded (#3479), or — on iPad — this tab is not
  // the focused one but stays mounted (`detachInactiveScreens={false}`), so its
  // off-screen bitmaps would otherwise linger for the whole session (#3803, see
  // BoardArtVisibilityProvider).
  const isBackgrounded = useIsAppBackgrounded();
  const boardArtVisible = useBoardArtVisible();
  const hidden = isBackgrounded || !boardArtVisible;
  const visibilityEpochRef = useRef({ hidden, epoch: 0 });
  if (visibilityEpochRef.current.hidden !== hidden) {
    visibilityEpochRef.current = { hidden, epoch: visibilityEpochRef.current.epoch + 1 };
  }
  const visibilityEpoch = visibilityEpochRef.current.epoch;
  const displayAttempt = JSON.stringify(
    paintedTestID === undefined
      ? [
          overlayUri,
          overlayLoadKey,
          liveOverlay?.identity,
          recyclingKey,
          displayIdentity,
          backgroundPaths,
          visibilityEpoch,
        ]
      : [
          overlayUri,
          overlayLoadKey,
          liveOverlay?.identity,
          recyclingKey,
          displayIdentity,
          backgroundPaths,
          visibilityEpoch,
          paintedTestID,
          mirrored ?? false,
        ],
  );
  const nativeOverlaySourceIdentity = JSON.stringify([overlayUri, overlayLoadKey, recyclingKey, visibilityEpoch]);
  const [nativeOverlayAttempt, setNativeOverlayAttempt] = useState({
    sourceIdentity: nativeOverlaySourceIdentity,
    generation: 0,
  });
  if (nativeOverlayAttempt.sourceIdentity !== nativeOverlaySourceIdentity) {
    // A -> B -> A creates a new native image even if B never displayed. Advance
    // before committing its children, so an old A display cannot own the new A.
    // React state keeps an abandoned render from advancing this generation.
    setNativeOverlayAttempt({
      sourceIdentity: nativeOverlaySourceIdentity,
      generation: nativeOverlayAttempt.generation + 1,
    });
  }
  const nativeOverlayIdentity = JSON.stringify([nativeOverlaySourceIdentity, nativeOverlayAttempt.generation]);
  // Queued callbacks keep the board/attempt they came from, even when a later
  // board reuses its URI and load key. Recovery still receives the captured key;
  // this guard owns only the local reveal, retention and screenshot marker.
  const overlayAttempt = JSON.stringify([nativeOverlayIdentity, retainPreviousOverlayFor, retainDisplayedOverlayFor]);
  const latestOverlayAttemptRef = useRef(overlayAttempt);
  latestOverlayAttemptRef.current = overlayAttempt;
  const overlayPainted = liveOverlay ? liveOverlay.displayed : paintedOverlayIdentity === nativeOverlayIdentity;
  const nativeBackgroundIdentity = (path: string) =>
    JSON.stringify(['background', backgroundImageUri(path), visibilityEpoch]);
  const mountedNativeLayersRef = useRef(new Map<string, { token: NativeImageToken; displayed: boolean }>());
  const displayedAttemptRef = useRef({
    identity: displayAttempt,
    nativeOverlayIdentity,
    reported: false,
  });
  if (
    displayedAttemptRef.current.identity !== displayAttempt ||
    displayedAttemptRef.current.nativeOverlayIdentity !== nativeOverlayIdentity
  ) {
    displayedAttemptRef.current = {
      identity: displayAttempt,
      nativeOverlayIdentity,
      reported: false,
    };
  }
  const onNativeMounted = useCallback((identity: string, token: NativeImageToken) => {
    mountedNativeLayersRef.current.set(identity, { token, displayed: token.displayed });
    displayedAttemptRef.current.reported = false;
    return () => {
      if (mountedNativeLayersRef.current.get(identity)?.token !== token) {
        return;
      }
      mountedNativeLayersRef.current.delete(identity);
      displayedAttemptRef.current.reported = false;
    };
  }, []);
  const onNativeDisplayed = useCallback((identity: string, token: NativeImageToken) => {
    const layer = mountedNativeLayersRef.current.get(identity);
    if (visibilityEpochRef.current.hidden || layer?.token !== token) {
      return false;
    }
    layer.displayed = true;
    token.displayed = true;
    return true;
  }, []);
  const actualLayersDisplayed = () =>
    (liveOverlay
      ? liveOverlay.displayed
      : mountedNativeLayersRef.current.get(nativeOverlayIdentity)?.displayed === true) &&
    backgroundPaths.every(
      (path) => mountedNativeLayersRef.current.get(nativeBackgroundIdentity(path))?.displayed === true,
    );
  const artReadinessRef = useRef<() => boolean>(() => false);
  const artReadinessCallbackRef = useRef(onArtReadinessChange);
  artReadinessCallbackRef.current = onArtReadinessChange;
  const reportArtDisplayed = () => {
    artReadinessCallbackRef.current?.(artReadinessRef.current());
    const current = displayedAttemptRef.current;
    if (
      hidden ||
      current.identity !== displayAttempt ||
      current.reported ||
      missingBackgroundCount > 0 ||
      !actualLayersDisplayed()
    ) {
      return;
    }
    current.reported = true;
    if (paintedTestID) {
      setPaintedAttempt({ identity: displayAttempt });
    }
    onArtDisplayed?.(overlayLoadKey ?? null);
  };
  const reportArtDisplayedRef = useRef(reportArtDisplayed);
  reportArtDisplayedRef.current = reportArtDisplayed;
  // Retargeting a recycled row can retain exactly the same native images.
  // Those views do not emit another display event merely for a new UUID.
  useEffect(() => {
    reportArtDisplayedRef.current();
  }, [displayAttempt, missingBackgroundCount, liveOverlay?.displayed]);
  // The last overlay that reported onLoad, kept only while retention is opted
  // into. Decorative: it never feeds the load-key accounting or the testID anchor.
  const [retainedOverlay, setRetainedOverlay] = useState<{ uri: string; identity: string } | null>(null);
  const [displayedOverlay, setDisplayedOverlay] = useState<{
    uri: string;
    identity: string;
    nativeIdentity: string;
  } | null>(null);
  // Hidden surfaces release their native images; returning needs a new display.
  useEffect(() => {
    if (!hidden) {
      return;
    }
    setPaintedOverlayIdentity(null);
    // A retained frame must not survive the surface being hidden: coming back
    // would paint the stale holds under a render that has not happened yet.
    setRetainedOverlay(null);
    setDisplayedOverlay(null);
  }, [hidden]);
  // A cached load may arrive before this passive effect. Keep a frame already
  // loaded for the new board while dropping the previous board's holds.
  useEffect(() => {
    setRetainedOverlay((previous) => (previous?.identity === retainPreviousOverlayFor ? previous : null));
  }, [retainPreviousOverlayFor]);
  useEffect(() => {
    // A cached image may display before passive effects. Preserve a display
    // already reported for this identity rather than erase its only event.
    setDisplayedOverlay((previous) => (previous?.identity === retainDisplayedOverlayFor ? previous : null));
  }, [retainDisplayedOverlayFor]);

  // Mirror the exact condition the overlay `<Image>` below renders under, so a
  // consumer waiting on a paint learns the instant there is nothing left to
  // paint — the app backgrounding, or this tab's board art being released while
  // the component stays mounted.
  //
  // A layout effect, so the report is made inside the commit that mounts the
  // image. A decoded image can fire `onLoad` within the frame, ahead of any
  // passive effect; the consumer would then hear the answer before it knew
  // there was an image to answer for. One image replacing another is reported
  // as the new one and nothing else: "nothing is mounted" in between would
  // be false.
  const overlayMountedKey = !hidden && overlayUri ? (overlayLoadKey ?? null) : null;
  const overlayImageMounted = !hidden && !!overlayUri;
  useLayoutEffect(() => {
    onOverlayMounted?.(overlayImageMounted ? overlayMountedKey : null);
  }, [onOverlayMounted, overlayImageMounted, overlayMountedKey]);
  // Unmount, or a consumer that is no longer listening. A new callback
  // identity counts as that: the old one hears `null`, the new one hears the
  // image above as freshly mounted, and a watch that had been answered starts
  // again. `useNativeClimbRender` keeps one identity for its whole life so
  // that this never happens to an image that has already painted.
  //
  // Both effects take an effect that runs again to mean an image that mounted
  // again. That does not hold under an `<Activity>` or a Suspense boundary
  // that hides this subtree: React runs layout effects again on the reveal
  // while the native image stays where it was and fires nothing, and a play
  // surface would be reported for a paint that is not coming. Nothing wraps
  // one in either today.
  useLayoutEffect(() => () => onOverlayMounted?.(null), [onOverlayMounted]);
  // What `revealWithOverlay` has already let through. `key` is the climb for
  // 'each-climb' and a constant for 'first-paint', so one comparison serves both.
  const [revealed, setRevealed] = useState<{ key: string | null } | null>(null);
  const revealIdentity = revealWithOverlay === 'each-climb' ? (recyclingKey ?? null) : null;
  // 'first-paint' is about the instance, not the climb: once this stack has been
  // on screen at all — because an overlay painted, or because the first climb's
  // overlay was already rendered and the caller never asked to wait — a later
  // climb must not blank it.
  const everShownRef = useRef(false);
  const awaitingOverlay =
    revealWithOverlay === 'each-climb'
      ? revealed === null || revealed.key !== revealIdentity
      : revealWithOverlay === 'first-paint' && revealed === null && !everShownRef.current;
  if (!awaitingOverlay && !hidden) {
    everShownRef.current = true;
  }
  const hasBackgrounds = backgroundPaths.length > 0;
  artReadinessRef.current = () =>
    !hidden &&
    !awaitingOverlay &&
    missingBackgroundCount === 0 &&
    hasBackgrounds &&
    (!overlayRequired ||
      (liveOverlay
        ? liveOverlay.displayed
        : mountedNativeLayersRef.current.get(nativeOverlayIdentity)?.displayed === true)) &&
    backgroundPaths.every(
      (path) => mountedNativeLayersRef.current.get(nativeBackgroundIdentity(path))?.displayed === true,
    );
  // `displayAttempt` already serialises the background paths; `hasBackgrounds`
  // is listed so the deps name every value the readiness check closes over.
  useLayoutEffect(() => {
    onArtReadinessChange?.(artReadinessRef.current());
    return () => onArtReadinessChange?.(false);
  }, [
    displayAttempt,
    missingBackgroundCount,
    overlayRequired,
    onArtReadinessChange,
    awaitingOverlay,
    hasBackgrounds,
    liveOverlay?.displayed,
  ]);
  useEffect(() => {
    if (liveOverlay?.displayed && revealWithOverlay) {
      setRevealed((previous) => (previous?.key === revealIdentity ? previous : { key: revealIdentity }));
    }
    reportArtDisplayedRef.current();
  }, [liveOverlay?.displayed, revealWithOverlay, revealIdentity, awaitingOverlay]);
  useEffect(() => {
    if (!awaitingOverlay) {
      return;
    }
    const timer = setTimeout(() => setRevealed({ key: revealIdentity }), OVERLAY_REVEAL_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [awaitingOverlay, revealIdentity]);
  const concealed = awaitingOverlay ? styles.concealed : null;
  const displayedBridge =
    retainDisplayedOverlayFor != null &&
    displayedOverlay?.identity === retainDisplayedOverlayFor &&
    displayedOverlay.nativeIdentity !== nativeOverlayIdentity
      ? displayedOverlay.uri
      : null;
  const bridgeOverlay =
    displayedBridge ??
    (retainPreviousOverlayFor != null &&
    retainedOverlay?.identity === retainPreviousOverlayFor &&
    retainedOverlay.uri !== overlayUri
      ? retainedOverlay.uri
      : null);
  const backgroundOpacityStyle = useMemo(
    () => (backgroundOpacity != null ? { opacity: backgroundOpacity } : null),
    [backgroundOpacity],
  );
  const baseLayerStyle = useMemo(
    () => (baseColor ? [styles.layer, { backgroundColor: baseColor }, backgroundOpacityStyle] : null),
    [baseColor, backgroundOpacityStyle],
  );
  const backgroundLayerStyle = useMemo(
    () => (backgroundOpacityStyle ? [styles.layer, backgroundOpacityStyle] : styles.layer),
    [backgroundOpacityStyle],
  );
  if (hidden) {
    return <View style={[styles.layer, mirrored && styles.mirrored]} />;
  }

  const resolveTransition = () => {
    if (
      suppressOverlayTransition ||
      retainPreviousOverlayFor != null ||
      retainDisplayedOverlayFor != null ||
      awaitingOverlay
    ) {
      return 0 as const;
    }
    return 150 as const;
  };
  return (
    // Without a transform Fabric can flatten this parent. Reparenting the
    // Android TextureView on mirror would drop its surface and flash the bare board.
    <View
      collapsable={liveOverlay === undefined || Platform.OS !== 'android'}
      style={[styles.layer, mirrored && styles.mirrored]}
    >
      {baseLayerStyle && backgroundPaths.length > 0 && (
        <View
          testID="layered-climb-image-base"
          style={concealed ? [baseLayerStyle, concealed] : baseLayerStyle}
          pointerEvents="none"
        />
      )}
      {shouldShowEmptyFallback && (
        <View testID="layered-climb-image-empty-fallback" style={[styles.layer, styles.emptyLayer]} />
      )}
      {backgroundPaths.map((path) => (
        <NativeImageLayer
          key={path}
          nativeDisplayIdentity={nativeBackgroundIdentity(path)}
          onNativeMounted={onNativeMounted}
          onNativeDisplayed={onNativeDisplayed}
          source={{ uri: backgroundImageUri(path) }}
          style={concealed ? [backgroundLayerStyle, concealed] : backgroundLayerStyle}
          contentFit="contain"
          // `memory`, not `memory-disk`: every layer in this stack is already a
          // file on disk that we own (bundled board photos, the renderer's
          // overlay PNGs). `memory-disk` made SDWebImage look the file up in
          // ITS disk cache and then write a second copy there, on a serial I/O
          // queue shared with every other image — duplicate work that piled up
          // on a throttled CPU (issue #5187). A memory miss re-reads our file,
          // which is exactly what the disk copy would have done.
          cachePolicy="memory"
          // Skip expo-image's main-thread downscale resample (the iOS app
          // hang). Sources are already sized to the surface — thumb-variant
          // backgrounds for the list, native-res for the play view — so
          // there's nothing large to downscale; the CALayer scales to fit.
          allowDownscaling={false}
          onError={(event) => onArtError?.(event)}
          onLoad={() => noteBoardArtInMemory(backgroundImageUri(path))}
          onDisplay={() => {
            noteBoardArtInMemory(backgroundImageUri(path));
            reportArtDisplayedRef.current();
          }}
        />
      ))}
      {missingBackgroundCount > 0 &&
        // Render one visible gray block per missing background layer. No
        // server fallback (no-network rule) — the user must SEE a missing
        // layer instead of an invisibly-incomplete render so they can
        // report it. Index keys are fine here: the count is deterministic
        // for a given board config and these placeholders have no state.
        Array.from({ length: missingBackgroundCount }, (_, layerIndex) => (
          <View
            key={`missing-${layerIndex}`}
            style={[styles.layer, styles.missingLayer, concealed]}
            accessibilityLabel="Missing background layer"
          />
        ))}
      {/* Scrim sits above the board photo, below the holds overlay, so the
          lit climb reads against a quieted board at thumbnail size. */}
      {dimBackground && <View style={[styles.layer, styles.dim]} pointerEvents="none" />}
      {underOverlay}
      {/* Bridge layer: the previous overlay, held while the next one renders so a
          per-tap surface never blanks. Decorative only — no onLoad/onError, no
          recyclingKey, no testID — so it cannot disturb the live overlay's
          exact-attempt accounting. */}
      {bridgeOverlay && !liveOverlay && (
        <Image
          key={`retained-${bridgeOverlay}`}
          source={{ uri: bridgeOverlay }}
          style={styles.layer}
          contentFit="contain"
          cachePolicy="memory"
          transition={0}
          allowDownscaling={false}
          pointerEvents="none"
        />
      )}
      {/* No overlay has ever painted and none is coming (no native renderer):
          let the caller draw the holds itself rather than showing none. */}
      {!overlayUri && !bridgeOverlay && !liveOverlay && emptyOverlayFallback}
      {/* A live drawable must be visible to report presentation. Concealing it
          until that callback would prevent the callback that reveals it. */}
      {liveOverlay ? (
        <View style={styles.layer} pointerEvents="none">
          {liveOverlay.node}
        </View>
      ) : null}
      {overlayUri && (
        <NativeImageLayer
          key={overlayLoadKey ?? overlayUri}
          nativeDisplayIdentity={nativeOverlayIdentity}
          onNativeMounted={onNativeMounted}
          onNativeDisplayed={onNativeDisplayed}
          source={{ uri: overlayUri }}
          style={concealed ? [styles.layer, concealed] : styles.layer}
          contentFit="contain"
          recyclingKey={recyclingKey}
          cachePolicy="memory"
          // Forced instant while retaining: a hold erased on this tap would
          // otherwise stay visible on the bridge layer for the whole fade.
          // ...and instant while the stack is held back: the reveal is the
          // transition, and a fade starting at `onLoad` would put the bare
          // board on screen after all.
          transition={resolveTransition()}
          // Overlay PNG is rasterized at the surface size (small for the
          // list/accessory, native for play) so no main-thread downscale
          // is needed — skip expo-image's resample.
          allowDownscaling={false}
          onLoad={() => {
            const emittingLoadKey = overlayLoadKey ?? null;
            const latestAttempt = latestOverlayAttemptRef.current;
            // `cachePolicy="memory"`: the decoded overlay is in memory from here
            // on, so the next surface to mount it can paint it straight away.
            noteBoardArtInMemory(overlayUri);
            // The holds are on the layer now: let the photo through with them.
            // Guarded like the marker below, so a late event from the previous
            // climb's image cannot reveal a row whose own overlay is still out.
            if (revealWithOverlay != null && latestAttempt === overlayAttempt) {
              setRevealed((previous) => (previous?.key === revealIdentity ? previous : { key: revealIdentity }));
            }
            if (retainPreviousOverlayFor != null && latestAttempt === overlayAttempt) {
              setRetainedOverlay((previous) =>
                previous?.uri === overlayUri && previous.identity === retainPreviousOverlayFor
                  ? previous
                  : { uri: overlayUri, identity: retainPreviousOverlayFor },
              );
            }
            onOverlayLoad?.(emittingLoadKey);
          }}
          onDisplay={() => {
            const emittingLoadKey = overlayLoadKey ?? null;
            const latestAttempt = latestOverlayAttemptRef.current;
            if (
              hidden ||
              displayedAttemptRef.current.nativeOverlayIdentity !== nativeOverlayIdentity ||
              latestAttempt !== overlayAttempt
            ) {
              return;
            }
            noteBoardArtInMemory(overlayUri, emittingLoadKey?.split(':')[0]);
            if (retainDisplayedOverlayFor != null) {
              setDisplayedOverlay((previous) =>
                previous?.nativeIdentity === nativeOverlayIdentity && previous.identity === retainDisplayedOverlayFor
                  ? previous
                  : { uri: overlayUri, identity: retainDisplayedOverlayFor, nativeIdentity: nativeOverlayIdentity },
              );
            }
            if (overlayTestID) {
              setPaintedOverlayIdentity(nativeOverlayIdentity);
            }
            onOverlayDisplay?.(emittingLoadKey);
            reportArtDisplayedRef.current();
          }}
          onError={(event) => {
            onOverlayError?.(event, overlayLoadKey ?? null);
            onArtError?.(event);
          }}
        />
      )}
      {aboveOverlay ? (
        <View
          testID="layered-climb-image-above-overlay"
          style={concealed ? [styles.layer, concealed] : styles.layer}
          pointerEvents="none"
        >
          {aboveOverlay}
        </View>
      ) : null}
      {awaitingOverlay && revealPlaceholderColor ? (
        <View
          testID="layered-climb-image-reveal-placeholder"
          style={[styles.layer, styles.revealPlaceholder, { backgroundColor: revealPlaceholderColor }]}
        />
      ) : null}
      {/* Screenshot/e2e anchor — see overlayPainted above. Transparent, full-bleed
          (so it has on-screen bounds Maestro can see), and pointer-transparent. */}
      {overlayTestID && overlayPainted && <View testID={overlayTestID} style={styles.layer} pointerEvents="none" />}
      {paintedTestID &&
        !hidden &&
        (overlayUri || liveOverlay) &&
        backgroundPaths.length > 0 &&
        missingBackgroundCount === 0 &&
        displayedAttemptRef.current.reported &&
        actualLayersDisplayed() &&
        paintedAttempt?.identity === displayAttempt && (
          <>
            <View testID={paintedTestID} style={styles.layer} pointerEvents="none" />
            {paintedExtraTestID && <View testID={paintedExtraTestID} style={styles.layer} pointerEvents="none" />}
          </>
        )}
    </View>
  );
});

export { LayeredClimbImage };

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  // Visible-but-not-screaming neutral gray: the user can see and report
  // a missing layer ("the play view has a gray rectangle"), but it isn't
  // so loud it looks like a crash. The whole point of the no-network
  // rule is that broken renders must be visible-broken.
  missingLayer: {
    backgroundColor: 'rgba(120, 120, 128, 0.28)',
  },
  emptyLayer: {
    backgroundColor: 'rgba(120, 120, 128, 0.28)',
  },
  // Subtle list-only board scrim. Tunable: drop dimBackground if the filled
  // hold style already separates the climb on a given board / in light mode.
  dim: {
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
  },
  mirrored: {
    transform: [{ scaleX: -1 }],
  },
  // Hidden, not unmounted: the images still load, which is what ends the wait.
  concealed: {
    opacity: 0,
  },
  // Same weight as the skeleton row's thumbnail block (ClimbListRowSkeleton).
  revealPlaceholder: {
    opacity: 0.55,
  },
});
