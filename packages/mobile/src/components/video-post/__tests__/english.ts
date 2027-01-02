import words from '../../../../../shared/i18n/locales/en-US/video.json';
import common from '../../../../../shared/i18n/locales/en-US/common.json';
import climbs from '../../../../../shared/i18n/locales/en-US/climbs.json';
import boards from '../../../../../shared/i18n/locales/en-US/boards.json';
import settings from '../../../../../shared/i18n/locales/en-US/settings.json';
import notifications from '../../../../../shared/i18n/locales/en-US/notifications.json';
import feed from '../../../../../shared/i18n/locales/en-US/feed.json';
import session from '../../../../../shared/i18n/locales/en-US/session.json';
import you from '../../../../../shared/i18n/locales/en-US/you.json';

type Values = Record<string, string | number>;
const catalogues: Record<string, unknown> = {
  video: words,
  common,
  climbs,
  boards,
  settings,
  notifications,
  feed,
  session,
  you,
};

function find(name: string, key: string): string | undefined {
  const found = key
    .split('.')
    .reduce<unknown>(
      (level, part) => (typeof level === 'object' && level !== null ? Reflect.get(level, part) : undefined),
      catalogues[name],
    );
  return typeof found === 'string' ? found : undefined;
}

/** The app's own English, so a test reads what a climber reads. A key that is in no catalogue comes back as it is. */
const translator =
  (given: string) =>
  (asked: string, values: Values = {}) => {
    const [name, key] = asked.includes(':') ? asked.split(':') : [given, asked];
    const plural = values.count === 1 ? 'one' : 'other';
    const found = find(name, key) ?? find(name, `${key}_${plural}`) ?? asked;
    return found.replace(/\{\{(\w+)\}\}/g, (_match, value: string) => String(values[value]));
  };

const translators = new Map<string, ReturnType<typeof translator>>();
const i18n = { language: 'en-US' };

/** Stands in for `react-i18next`. */
export const reactI18next = {
  useTranslation: (name = 'common') => {
    const t = translators.get(name) ?? translator(name);
    translators.set(name, t);
    return { t, i18n };
  },
};
