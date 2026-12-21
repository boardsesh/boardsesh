/**
 * Whether typed text reads as a postcode. The app answers a postcode with the
 * OS geocoder; the web can't look one up yet (the places table holds cities
 * only), so it says to try the town name. Covers GB (full or outward code),
 * US, CA, AU, NZ, IE (Eircode), DE, FR, ES, IT and NL. Deliberately loose: it
 * only decides which lookup a submit falls back to, never what gets shown
 * first, so a gym called "K2" still wins through name matching.
 */

const POSTCODE_PATTERNS: readonly RegExp[] = [
  // AU and NZ (4 digits); US, DE, FR, ES and IT (5 digits)
  /^\d{4,5}$/,
  // US ZIP+4
  /^\d{5}-\d{4}$/,
  // GB: "SE1 7PB", "SE17PB" or the outward code alone, "SE1"
  /^[a-z]{1,2}\d[a-z\d]?(?: ?\d[a-z]{2})?$/,
  // CA: "K1A 0B1"
  /^[a-z]\d[a-z] ?\d[a-z]\d$/,
  // NL: "1012 AB"
  /^\d{4} ?[a-z]{2}$/,
  // IE Eircode: "D02 X285", "D6W 1234"
  /^[a-z]\d[\dw] ?[a-z\d]{4}$/,
];

export function looksLikePostcode(text: string): boolean {
  const candidate = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    candidate.length >= 2 && candidate.length <= 10 && POSTCODE_PATTERNS.some((pattern) => pattern.test(candidate))
  );
}
