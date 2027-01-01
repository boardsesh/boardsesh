// `useTranslation` over the real en-US catalogs, so a test reads what a climber reads.
import auth from '../../../../../../../shared/i18n/locales/en-US/auth.json';
import climbs from '../../../../../../../shared/i18n/locales/en-US/climbs.json';
import common from '../../../../../../../shared/i18n/locales/en-US/common.json';
import feed from '../../../../../../../shared/i18n/locales/en-US/feed.json';
import session from '../../../../../../../shared/i18n/locales/en-US/session.json';
import you from '../../../../../../../shared/i18n/locales/en-US/you.json';

const catalogs: Record<string, unknown> = { auth, climbs, common, feed, session, you };

function lookup(namespace: string, key: string): string | undefined {
  let node = catalogs[namespace];
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) {
      return undefined;
    }
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

function translate(namespace: string, key: string, options: Record<string, unknown> = {}): string {
  const plural = typeof options.count === 'number' ? `${key}_${options.count === 1 ? 'one' : 'other'}` : key;
  const template = lookup(namespace, plural) ?? lookup(namespace, key);
  if (template === undefined) {
    throw new Error(`No English string for ${namespace}:${key}`);
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const value = options[name];
    return typeof value === 'string' || typeof value === 'number' ? `${value}` : '';
  });
}

const ENGLISH = { language: 'en-US' };
const translators = new Map<string, (key: string, options?: Record<string, unknown>) => string>();

/** Stable per namespace, like the real one: a new `t` each render would hide a broken memo. */
export function useTranslation(namespace = 'common') {
  let t = translators.get(namespace);
  if (!t) {
    t = (key, options) => translate(namespace, key, options);
    translators.set(namespace, t);
  }
  return { t, i18n: ENGLISH };
}
