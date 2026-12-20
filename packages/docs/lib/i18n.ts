import { defineI18n } from 'fumadocs-core/i18n';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';

export const i18n = defineI18n({
  defaultLanguage: 'en',
  languages: [...DOCS_LANGUAGES],
  hideLocale: 'never',
  fallbackLanguage: null,
});
