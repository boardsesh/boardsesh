import { AUTHORIZE_SAMPLE, TOKEN_SAMPLE, SYNC_SAMPLE, OPENAPI_URL, TOKEN_RESPONSE_SAMPLE } from './samples';

export const GUIDE_SECTIONS = {
  auth: ['registration', 'authorize', 'credentials', 'disconnect'],
  sync: ['snapshot', 'changes', 'sessions', 'recovery', 'poll', 'attribution'],
  errors: ['status', 'limits', 'versions'],
  reference: ['contract'],
  changelog: ['contract'],
} as const;
export type GuideSlug = keyof typeof GUIDE_SECTIONS;
export const GUIDE_SLUGS = Object.keys(GUIDE_SECTIONS) as GuideSlug[];
export const EXAMPLE_URL = 'https://raw.githubusercontent.com/boardsesh/boardsesh/main/examples/logbook-sync.ts';
export const MOCK_COMMAND = `# Prism requires Node 24.18 or newer.\nnpm exec --yes @stoplight/prism-cli@5.16.0 -- mock ${OPENAPI_URL}`;
export const EXAMPLE_COMMAND = 'node logbook-sync.ts connect --client-id YOUR_CLIENT_ID --file /private/boardsesh.json';

export function guideCode(slug: GuideSlug, section: string): string | undefined {
  if (slug === 'auth' && section === 'authorize') return `${AUTHORIZE_SAMPLE}\n\n${TOKEN_SAMPLE}`;
  if (slug === 'sync' && section === 'snapshot') return SYNC_SAMPLE;
  if (slug === 'sync' && section === 'recovery') return EXAMPLE_COMMAND;
  if (slug === 'reference') return MOCK_COMMAND;
  return undefined;
}

export const CODE_SAMPLES = {
  authorize: AUTHORIZE_SAMPLE,
  token: TOKEN_SAMPLE,
  tokenResponse: TOKEN_RESPONSE_SAMPLE,
  sync: SYNC_SAMPLE,
  authAuthorize: `${AUTHORIZE_SAMPLE}\n\n${TOKEN_SAMPLE}`,
  example: EXAMPLE_COMMAND,
  mock: MOCK_COMMAND,
} as const;
export type CodeSampleId = keyof typeof CODE_SAMPLES;
