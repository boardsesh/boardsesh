'use client';

import { createOpenAPIPage } from 'fumadocs-openapi/ui';

/** Publishing docs never enables requests using a reader's credentials. */
export const OpenAPIPage = createOpenAPIPage({ playground: { enabled: false } });
