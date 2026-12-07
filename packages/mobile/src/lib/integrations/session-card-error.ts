import { extractGraphqlCode } from '../graphql/extract-error-message';

/** Mirrors the backend's `SESSION_CARD_BUSY_CODE`: the render queue was full, not the session. */
export const SESSION_CARD_BUSY_CODE = 'SESSION_CARD_BUSY';

type Translate = (key: string) => string;

/** What the card sheet says when its preview failed. Literal keys, so the i18n orphan check finds both. */
export function sessionCardLoadErrorMessage(error: unknown, t: Translate): string {
  return extractGraphqlCode(error) === SESSION_CARD_BUSY_CODE
    ? t('summary.stravaCard.busy')
    : t('summary.stravaCard.loadFailed');
}
