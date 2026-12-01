import { createOpenAPI } from 'fumadocs-openapi/server';

/** Both specs are generated locally before Next builds; readers make no CORS request. */
export const openapi = createOpenAPI({
  input: { partner: './public/openapi-partner.json', rest: './public/openapi-rest.json' },
});
