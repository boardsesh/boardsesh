import { describe, expect, it } from 'vite-plus/test';
import { buildAgentIndex } from '../agent-index';

const pages = '- [Help](https://docs.boardsesh.com/en/help)\n- [FAQ](https://docs.boardsesh.com/en/faq)';

describe('agent index publication', () => {
  it('keeps help and FAQ while omitting unavailable partner instructions', () => {
    const index = buildAgentIndex(pages, 'unavailable');
    expect(index).toContain(pages);
    for (const detail of [
      'developers/apps',
      'api.boardsesh.com',
      'oauth',
      'OpenAPI',
      'logbook-sync.ts',
      'PKCE',
      'first sync',
      '## Files',
    ]) {
      expect(index).not.toContain(detail);
    }
  });
  it.each(['invitation', 'open'] as const)('keeps published partner instructions in %s', (publication) => {
    const index = buildAgentIndex(pages, publication);
    expect(index).toContain(pages);
    expect(index).toContain('https://api.boardsesh.com/.well-known/oauth-authorization-server/api/auth');
    expect(index).toContain('PKCE');
    expect(index).toContain(publication === 'invitation' ? 'Registration is invite-only' : 'Registration is open');
    if (publication === 'open') {
      expect(index).toContain('confirm your email in the developer console');
      expect(index).toContain('accept the developer terms');
    }
  });
});
