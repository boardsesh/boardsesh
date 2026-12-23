import { useEffect, useState } from 'react';
import { reportError } from '../lib/error-reporting';
import { markStartup } from '../lib/profiling/startup-profile';
import { loadRequiredFonts } from '../lib/required-fonts';

/**
 * Loads the fonts the first screen draws with (icon font included) and says
 * when they are ready, for the root layout's splash gate. A font that fails is
 * reported and the app goes on without it: a missing glyph beats a splash that
 * never lifts. Split out of application-root.tsx, which is at its length cap.
 */
export function useRequiredFontsReady(): boolean {
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    markStartup('fonts.start');
    let cancelled = false;
    let fontOutcome: 'ready' | 'error' = 'ready';
    void loadRequiredFonts((error, fontFamily) => {
      reportError(error, { tags: { source: 'icon-font', fontFamily, phase: 'mount' } });
    })
      .catch((error: unknown) => {
        fontOutcome = 'error';
        reportError(error, { tags: { source: 'icon-font', phase: 'preload' } });
      })
      .finally(() => {
        if (!cancelled) {
          markStartup('fonts.ready', fontOutcome);
          setFontsReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return fontsReady;
}
