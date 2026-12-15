import english from '@boardsesh/i18n/locales/en-US/notifications.json';
import spanish from '@boardsesh/i18n/locales/es/notifications.json';
import french from '@boardsesh/i18n/locales/fr/notifications.json';
import german from '@boardsesh/i18n/locales/de/notifications.json';
import italian from '@boardsesh/i18n/locales/it/notifications.json';
import chinese from '@boardsesh/i18n/locales/zh-CN/notifications.json';

/**
 * The `notifications` catalogs a product push reads its copy from, by the
 * locale the device registered (`notification_devices.locale`). A locale the
 * backend has no catalog for reads English.
 */
const catalogs: Record<string, typeof english> = {
  'en-US': english,
  es: spanish,
  fr: french,
  de: german,
  it: italian,
  'zh-CN': chinese,
};

/** The `push` strings for a device locale. */
export function pushStrings(locale: string): (typeof english)['push'] {
  return (catalogs[locale] ?? english).push;
}
