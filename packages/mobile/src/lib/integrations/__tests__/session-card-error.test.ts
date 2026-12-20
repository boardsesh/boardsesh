import { describe, expect, it } from 'vite-plus/test';
import { sessionCardLoadErrorMessage } from '../session-card-error';

const t = (key: string) => key;

describe('sessionCardLoadErrorMessage', () => {
  it('asks the climber to try again in a moment when the renderer is busy', () => {
    const busy = { response: { errors: [{ message: 'busy', extensions: { code: 'SESSION_CARD_BUSY' } }] } };
    expect(sessionCardLoadErrorMessage(busy, t)).toBe('summary.stravaCard.busy');
  });

  it('keeps the session-saving hint for every other failure', () => {
    expect(sessionCardLoadErrorMessage(new Error('Network request failed'), t)).toBe('summary.stravaCard.loadFailed');
    const other = { response: { errors: [{ message: 'nope', extensions: { code: 'RATE_LIMITED' } }] } };
    expect(sessionCardLoadErrorMessage(other, t)).toBe('summary.stravaCard.loadFailed');
  });
});
