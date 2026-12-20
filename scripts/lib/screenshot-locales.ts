export const CAPTION_LOCALES = ['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'] as const;
export type CaptionLocale = (typeof CAPTION_LOCALES)[number];
export const STORE_CAPTION_LOCALES: Readonly<Record<string, CaptionLocale>> = {
  'en-US': 'en-US',
  'es-ES': 'es',
  'es-MX': 'es',
  'fr-FR': 'fr',
  'de-DE': 'de',
  it: 'it',
  'zh-Hans': 'zh-CN',
};

export function captionLocaleForStore(platform: 'ios' | 'android', storeLocale: string): CaptionLocale {
  if (platform === 'android') {
    return 'en-US';
  }
  const locale = STORE_CAPTION_LOCALES[storeLocale];
  if (!locale) {
    throw new Error(`No screenshot captions for Apple store locale ${storeLocale}`);
  }
  return locale;
}
