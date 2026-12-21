import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next, { type TFunction } from 'i18next';

// The real `comps` catalogs of every shipped locale behind one i18next
// instance, for tests that check the words a climber reads.

const LOCALES_DIR = fileURLToPath(new URL('../../../../../shared/i18n/locales', import.meta.url));

export const COMPS_LOCALES = readdirSync(LOCALES_DIR).filter((entry) => !entry.startsWith('.'));

const instance = i18next.createInstance();
void instance.init({
  resources: Object.fromEntries(
    COMPS_LOCALES.map((locale) => [
      locale,
      { comps: JSON.parse(readFileSync(`${LOCALES_DIR}/${locale}/comps.json`, 'utf8')) as object },
    ]),
  ),
  ns: ['comps'],
  defaultNS: 'comps',
  interpolation: { escapeValue: false },
  initAsync: false,
});

export function compsT(locale: string): TFunction<'comps'> {
  return instance.getFixedT(locale, 'comps') as unknown as TFunction<'comps'>;
}
