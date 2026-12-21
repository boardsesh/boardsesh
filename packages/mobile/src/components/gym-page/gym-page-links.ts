// The links the gym page hands to the system: the gym's website, phone, email
// and a maps search. Pure string checks; the view model re-exports them.

/** Whether a gym-typed field has anything in it. */
export function present(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

const HTTP_URL = /^https?:\/\//i;
/** A host with at least one dot and nothing a URL can't carry, then an optional path. */
const WEB_ADDRESS = /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#][^\s]*)?$/i;

/**
 * The gym's website as a web link. A gym types its own website, often without
 * a scheme ("crux.com"); anything that isn't a plain web address is refused
 * rather than handed to the system. String checks rather than `URL`: React
 * Native's `URL` leaves several getters unimplemented.
 */
export function gymWebsiteUrl(website: string | null | undefined): string | null {
  if (!present(website)) {
    return null;
  }
  const trimmed = (website ?? '').trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !HTTP_URL.test(trimmed)) {
    return null;
  }
  const candidate = HTTP_URL.test(trimmed) ? trimmed : `https://${trimmed}`;
  return WEB_ADDRESS.test(candidate) ? candidate : null;
}

/** The website as people say it: no scheme, no trailing slash. */
export function gymWebsiteLabel(website: string): string {
  return website
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/$/, '');
}

/** A `tel:` link with only the characters a dialler reads. */
export function gymPhoneUrl(phone: string | null | undefined): string | null {
  if (!present(phone)) {
    return null;
  }
  const dial = (phone ?? '').replace(/[^\d+]/g, '');
  return /\d{3,}/.test(dial) ? `tel:${dial}` : null;
}

/** A `mailto:` link for an address that looks like one. */
export function gymEmailUrl(email: string | null | undefined): string | null {
  if (!present(email)) {
    return null;
  }
  const trimmed = (email ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? `mailto:${trimmed}` : null;
}

/**
 * A maps search for the gym: Apple Maps on iOS, Google Maps elsewhere (its
 * https link opens the app on Android). Coordinates win over the address, which
 * a gym types by hand; the name rides along so the pin is labelled.
 */
export function gymMapsUrl(
  gym: { name: string; address?: string | null; latitude?: number | null; longitude?: number | null },
  platform: 'ios' | 'android' | 'web',
): string | null {
  const hasCoordinates =
    typeof gym.latitude === 'number' &&
    typeof gym.longitude === 'number' &&
    Number.isFinite(gym.latitude) &&
    Number.isFinite(gym.longitude);
  if (!hasCoordinates && !present(gym.address)) {
    return null;
  }
  if (platform === 'ios') {
    const where = hasCoordinates
      ? `ll=${gym.latitude},${gym.longitude}`
      : `address=${encodeURIComponent((gym.address ?? '').trim())}`;
    return `https://maps.apple.com/?q=${encodeURIComponent(gym.name)}&${where}`;
  }
  const query = hasCoordinates ? `${gym.latitude},${gym.longitude}` : `${gym.name}, ${(gym.address ?? '').trim()}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** Only the schemes the page builds are ever opened (a gym's own website may still be http). */
export function isGymPageExternalUrl(url: string): boolean {
  return /^(https?:\/\/|tel:|mailto:)/i.test(url);
}
