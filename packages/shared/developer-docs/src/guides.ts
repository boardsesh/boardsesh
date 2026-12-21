import {
  AUTHORIZE_SAMPLE,
  CLIENT_AUTH_SAMPLE,
  KILTER_PREVIEW_SAMPLE,
  OPENAPI_URL,
  REFRESH_SAMPLE,
  REVOKE_SAMPLE,
  SCOPES_SAMPLE,
  SYNC_SAMPLE,
  TOKEN_RESPONSE_SAMPLE,
  TOKEN_SAMPLE,
  WEBHOOK_REQUEST_SAMPLE,
  WEBHOOK_VERIFY_SAMPLE,
  WORKOUT_CONFLICT_SAMPLE,
  WORKOUT_CREATE_SAMPLE,
  WORKOUT_INVALID_SAMPLE,
  WORKOUT_RESULT_SAMPLE,
} from './samples';

export const GUIDE_SECTIONS = {
  auth: ['registration', 'authorize', 'credentials', 'disconnect'],
  sync: ['snapshot', 'changes', 'sessions', 'recovery', 'poll', 'attribution', 'images'],
  errors: ['status', 'limits', 'versions'],
  webhooks: ['setup', 'verify', 'events', 'request', 'signature', 'respond', 'retries', 'failing', 'change', 'fair'],
  workouts: ['create', 'launch', 'lifecycle', 'duplicates', 'results', 'limits', 'retention'],
  reference: ['contract'],
  changelog: ['contract'],
} as const;
export type GuideSlug = keyof typeof GUIDE_SECTIONS;
export const GUIDE_SLUGS = Object.keys(GUIDE_SECTIONS) as GuideSlug[];
export const EXAMPLE_URL = 'https://raw.githubusercontent.com/boardsesh/boardsesh/main/examples/logbook-sync.ts';
export const MOCK_COMMAND = `# Prism requires Node 24.18 or newer.\nnpm exec --yes @stoplight/prism-cli@5.16.0 -- mock ${OPENAPI_URL}`;
export const EXAMPLE_COMMAND = 'node logbook-sync.ts connect --client-id YOUR_CLIENT_ID --file /private/boardsesh.json';

export function guideCode(slug: GuideSlug, section: string): string | undefined {
  if (slug === 'auth' && section === 'authorize') {
    return `${AUTHORIZE_SAMPLE}\n\n${TOKEN_SAMPLE}`;
  }
  if (slug === 'sync' && section === 'snapshot') {
    return SYNC_SAMPLE;
  }
  if (slug === 'sync' && section === 'recovery') {
    return EXAMPLE_COMMAND;
  }
  if (slug === 'reference') {
    return MOCK_COMMAND;
  }
  return undefined;
}

export const CODE_SAMPLES = {
  kilterPreview: KILTER_PREVIEW_SAMPLE,
  authorize: AUTHORIZE_SAMPLE,
  token: TOKEN_SAMPLE,
  tokenResponse: TOKEN_RESPONSE_SAMPLE,
  refresh: REFRESH_SAMPLE,
  clientAuth: CLIENT_AUTH_SAMPLE,
  revoke: REVOKE_SAMPLE,
  scopes: SCOPES_SAMPLE,
  webhookRequest: WEBHOOK_REQUEST_SAMPLE,
  webhookVerify: WEBHOOK_VERIFY_SAMPLE,
  workoutCreate: WORKOUT_CREATE_SAMPLE,
  workoutConflict: WORKOUT_CONFLICT_SAMPLE,
  workoutInvalid: WORKOUT_INVALID_SAMPLE,
  workoutResult: WORKOUT_RESULT_SAMPLE,
  sync: SYNC_SAMPLE,
  authAuthorize: `${AUTHORIZE_SAMPLE}\n\n${TOKEN_SAMPLE}`,
  example: EXAMPLE_COMMAND,
  mock: MOCK_COMMAND,
} as const;
export type CodeSampleId = keyof typeof CODE_SAMPLES;
