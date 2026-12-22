/**
 * Code samples for the public developer docs. Never translated: they are
 * requests a developer copies. Every value comes from docs/integrations/partner-api.md and
 * is checked against the backend (token lifetimes, scope names, limits).
 */

export const API_HOST = 'https://api.boardsesh.com';
export const OPENAPI_URL = `${API_HOST}/v1/openapi.json`;
export const KILTER_PREVIEW_SAMPLE = `curl '${API_HOST}/v1/previews/kilter?uuid=9c148ce710184d489401fc7c17caee4c&angle=35'
curl '${API_HOST}/v1/previews/kilter.jpg?uuid=9c148ce710184d489401fc7c17caee4c&angle=35' -o climb.jpg`;
export const SUPPORT_EMAIL = 'support@boardsesh.com';

/**
 * The numbers the page states. The backend owns them and none lives in a
 * package the web may import, so `__tests__/docs-limits-drift.test.ts` reads
 * the backend source and fails when one of these differs.
 */
export const EARLY_ACCESS_LIVE_CLIMBERS = 25;
export const EARLY_ACCESS_NEW_PER_DAY = 20;
export const APPS_PER_DEVELOPER = 10;
/** New apps one account may register in any rolling window, deleted apps included. */
export const APP_REGISTRATIONS_PER_WINDOW = 20;
export const APP_REGISTRATION_WINDOW_DAYS = 30;
export const REDIRECT_URIS_PER_APP = 10;
export const ACCESS_TOKEN_SECONDS = 3600;
export const REFRESH_TOKEN_DAYS = 90;
export const CODE_SECONDS = 60;
export const API_PER_CLIMBER = 120;
export const API_PER_APP = 6000;
export const TOKEN_EXCHANGE_PER_APP_AND_IP = 60;
export const REFRESH_PER_CLIMBER = 10;
/** Climb image URL fetches that reach Boardsesh, per client IP per minute. */
export const IMAGE_FETCHES_PER_IP = 600;
/** New climb images drawn per app per minute; an image already drawn is free. */
export const IMAGE_RENDERS_PER_APP = 60;

/** Webhook delivery numbers the webhooks guide states. */
export const WEBHOOK_DEADLINE_SECONDS = 5;
export const WEBHOOK_SLOW_SECONDS = 4;
export const WEBHOOK_MAX_ATTEMPTS = 10;
export const WEBHOOK_EVENT_MAX_AGE_HOURS = 72;
export const WEBHOOK_SWITCH_OFF_HOURS = 72;
export const WEBHOOK_OPEN_DELIVERIES_PER_APP = 50;
export const WEBHOOK_TESTS_PER_APP_PER_HOUR = 10;
export const WEBHOOK_TESTS_PER_DEVELOPER_PER_HOUR = 30;
export const WEBHOOK_SECRET_OVERLAP_HOURS = 24;
/** Unfinished workouts one app may hold for one climber. */
export const WORKOUTS_UNFINISHED_PER_CLIMBER = 20;

export const AUTHORIZE_SAMPLE = `GET ${API_HOST}/api/auth/oauth2/authorize
    ?response_type=code
    &client_id=YOUR_CLIENT_ID
    &redirect_uri=com.example.app%3A%2Foauth%2Fboardsesh
    &scope=logbook%3Aread%20profile%3Aread%20offline_access
    &resource=https%3A%2F%2Fapi.boardsesh.com%2Fv1
    &state=8f3c...
    &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
    &code_challenge_method=S256`;

export const TOKEN_SAMPLE = `curl -X POST ${API_HOST}/api/auth/oauth2/token \\
  -d grant_type=authorization_code \\
  -d code=SplxlOBeZQQYbYS6WxSbIA \\
  -d redirect_uri=com.example.app%3A%2Foauth%2Fboardsesh \\
  -d client_id=YOUR_CLIENT_ID \\
  -d code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk \\
  -d resource=https%3A%2F%2Fapi.boardsesh.com%2Fv1`;

export const TOKEN_RESPONSE_SAMPLE = `{
  "token_type": "Bearer",
  "access_token": "2YotnFZFEjr1zCsicMWpAA...",
  "expires_in": ${ACCESS_TOKEN_SECONDS},
  "refresh_token": "tGzv3JOkF0XG5Qx2TlKWIA...",
  "scope": "logbook:read profile:read offline_access"
}`;

export const REFRESH_SAMPLE = `curl -X POST ${API_HOST}/api/auth/oauth2/token \\
  -d grant_type=refresh_token \\
  -d refresh_token=tGzv3JOkF0XG5Qx2TlKWIA... \\
  -d client_id=YOUR_CLIENT_ID \\
  -d resource=https%3A%2F%2Fapi.boardsesh.com%2Fv1`;

export const CLIENT_AUTH_SAMPLE = `# client_secret_post: the secret goes in the form body
curl -X POST ${API_HOST}/api/auth/oauth2/token \\
  -d grant_type=refresh_token \\
  -d refresh_token=tGzv3JOkF0XG5Qx2TlKWIA... \\
  -d client_id=YOUR_CLIENT_ID \\
  -d client_secret=YOUR_CLIENT_SECRET \\
  -d resource=https%3A%2F%2Fapi.boardsesh.com%2Fv1

# client_secret_basic: the client ID and secret go in the Authorization header
curl -X POST ${API_HOST}/api/auth/oauth2/token \\
  -u "YOUR_CLIENT_ID:YOUR_CLIENT_SECRET" \\
  -d grant_type=refresh_token \\
  -d refresh_token=tGzv3JOkF0XG5Qx2TlKWIA... \\
  -d resource=https%3A%2F%2Fapi.boardsesh.com%2Fv1`;

export const REVOKE_SAMPLE = `curl -X POST ${API_HOST}/api/auth/oauth2/revoke \\
  -d token=tGzv3JOkF0XG5Qx2TlKWIA... \\
  -d client_id=YOUR_CLIENT_ID`;

export const SCOPES_SAMPLE = `# Sessions and every workout, including ones from other apps
&scope=logbook%3Aread%20sessions%3Aread%20offline_access

# Create workouts and read their results
&scope=workouts%3Awrite%20workouts%3Aread%20offline_access`;

export const WEBHOOK_REQUEST_SAMPLE = `POST /hooks/boardsesh HTTP/1.1
Host: api.example.com
Content-Type: application/json
Boardsesh-Event: workout.completed
Boardsesh-Delivery-Id: 7e0a4b0c-1f3d-4c5e-9a2b-6d8e0f1a2b3c
Boardsesh-Signature: t=1758150000,v1=5f1c...

{
  "id": "evt_5b2d9c7e-3a41-4e8f-b6d0-91c2f7a8e4d3",
  "type": "workout.completed",
  "occurredAt": "2026-09-18T18:41:55.000Z",
  "user": "usr_7Qk3Vb9Xh2Lm4Np8Rs1Tw6",
  "workoutId": "wk_01J9X7ZQ3M"
}`;

export const WEBHOOK_VERIFY_SAMPLE = `import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

function verify(rawBody, header, secret) {
  const pairs = header.split(',').map((part) => part.split('='));
  const timestamp = pairs.find(([key]) => key === 't')?.[1];
  const signatures = pairs.filter(([key]) => key === 'v1').map(([, value]) => value);
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(\`\${timestamp}.\${rawBody}\`).digest('hex'));
  return signatures.some((signature) => {
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks).toString('utf8');
  if (!verify(rawBody, request.headers['boardsesh-signature'] ?? '', process.env.BOARDSESH_WEBHOOK_SECRET)) {
    response.writeHead(401).end();
    return;
  }
  const event = JSON.parse(rawBody);
  // Save event.id first. If you have seen it before, skip the work below.
  response.writeHead(204).end(); // Then answer 2xx and do the work afterwards.
  // Sync or fetch the workout here.
}).listen(8080);`;

export const WORKOUT_CREATE_SAMPLE = `curl -X POST ${API_HOST}/v1/workouts \\
  -H "Authorization: Bearer 2YotnFZFEjr1zCsicMWpAA..." \\
  -H "Idempotency-Key: 0f4d6a2e-7b1c-4e8a-9d35-2c6f1a8b4e70" \\
  -H "Content-Type: application/json" \\
  -d '{
    "externalRef": "session_88213",
    "title": "Easy volume",
    "blocks": [{ "type": "volume", "targetGrade": { "scale": "v", "value": 3 }, "climbCount": 8 }]
  }'

HTTP/1.1 201 Created
{
  "id": "wk_01J9X7ZQ3M",
  "externalRef": "session_88213",
  "status": "created",
  "launchUrl": "https://www.boardsesh.com/w/wk_01J9X7ZQ3M",
  "appUrl": "com.boardsesh.app://w/wk_01J9X7ZQ3M",
  "expiresAt": "2026-09-25T00:00:00.000Z",
  "blocks": [{ "index": 0, "type": "volume", "support": "native" }]
}`;

export const WORKOUT_CONFLICT_SAMPLE = `HTTP/1.1 409 Conflict
{
  "error": "conflict",
  "message": "externalRef already names a workout. Use a new reference for a replacement.",
  "requestId": "req_...",
  "existing": {
    "id": "wk_01J9X7ZQ3M",
    "externalRef": "session_88213",
    "status": "created",
    "launchUrl": "https://www.boardsesh.com/w/wk_01J9X7ZQ3M",
    "appUrl": "com.boardsesh.app://w/wk_01J9X7ZQ3M",
    "expiresAt": "2026-09-25T00:00:00.000Z",
    "blocks": [{ "index": 0, "type": "volume", "support": "native" }]
  }
}`;

export const WORKOUT_INVALID_SAMPLE = `HTTP/1.1 422 Unprocessable Content
{
  "error": "invalid_block",
  "message": "What is wrong with the field",
  "requestId": "req_...",
  "field": "blocks.0.climbCount"
}`;

/** Abbreviated: a real answer also carries the workout's title, notes, spec and more result fields. */
export const WORKOUT_RESULT_SAMPLE = `curl ${API_HOST}/v1/workouts/wk_01J9X7ZQ3M \\
  -H "Authorization: Bearer 2YotnFZFEjr1zCsicMWpAA..."

{
  "id": "wk_01J9X7ZQ3M",
  "status": "completed",
  // ...the fields from the create response, then:
  "results": {
    "completion": "ended",
    "session": { "startedAt": "2026-09-18T17:32:10Z", "endedAt": "2026-09-18T18:41:55Z", "durationSeconds": 4185 },
    "ticks": [{ "id": "0d6c4a2e-...", "status": "send", "attempts": 2, "blockIndex": 0 }],
    "blocks": [{ "index": 0, "type": "volume", "support": "native" }]
  }
}

# A finished workout with more ticks than the cap
{ "id": "wk_01J9X7ZQ3M", "status": "completed", "resultsOmitted": "too_large" }`;

export const SYNC_SAMPLE = `curl "${API_HOST}/v1/logbook/changes?limit=100" \\
  -H "Authorization: Bearer 2YotnFZFEjr1zCsicMWpAA..."

{
  "changes": [
    { "type": "tick", "tick": { "id": "0d6c4a2e-...", "status": "send", "attempts": 3 } },
    { "type": "tick.deleted", "id": "9a1f7c3d-..." }
  ],
  "cursor": "c3.eyJraW5kIjo...",
  "hasMore": true
}`;

export const SCOPES = [
  { scope: 'logbook:read', key: 'logbook' },
  { scope: 'sessions:read', key: 'sessions' },
  { scope: 'profile:read', key: 'profile' },
  { scope: 'offline_access', key: 'offline' },
] as const;

/** Statuses and error codes the API answers, in the order the page lists them. */
export const ERRORS = [
  { status: '401', code: 'invalid_token', key: 'invalidToken' },
  { status: '403', code: 'insufficient_scope', key: 'insufficientScope' },
  { status: '410', code: 'cursor_expired', key: 'cursorExpired' },
  { status: '429', code: 'rate_limited', key: 'rateLimited' },
  { status: '503', code: null, key: 'busy' },
] as const;
