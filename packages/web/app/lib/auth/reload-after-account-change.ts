import { detectLocale } from '../i18n/detect-locale';
import { localeHref } from '../i18n/locale-href';

// A beforeunload prompt can cancel the navigation. The retired page refuses every
// request, so the climber's next tap or key press tries again.
const RETRY_EVENTS = ['pointerdown', 'keydown'] as const;

export type ReloadTarget = {
  readonly location: Pick<Location, 'pathname' | 'replace' | 'reload'>;
  readonly addEventListener: (type: (typeof RETRY_EVENTS)[number], listener: () => void) => void;
};

/**
 * A page that saw another account keeps no Router Cache or private props: it
 * starts over at its locale root. Unattended kiosk displays reload in place.
 */
export function reloadAfterAccountChange(target: ReloadTarget = window): void {
  const { locale, strippedPath } = detectLocale(target.location.pathname);
  const inPlace = strippedPath.startsWith('/kiosk/');
  const navigate = () => (inPlace ? target.location.reload() : target.location.replace(localeHref('/', locale)));
  for (const type of RETRY_EVENTS) {
    target.addEventListener(type, navigate);
  }
  navigate();
}
