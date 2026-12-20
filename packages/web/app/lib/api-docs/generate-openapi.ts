import { generateOpenApiDocument as generateSharedOpenApiDocument } from '@boardsesh/web-api-docs';

/** Keep www's deployment-origin behavior at its platform boundary. */
function httpsOrigin(origin: string | undefined): string | undefined {
  const trimmed = origin?.trim();
  return trimmed?.startsWith('https://') ? trimmed : undefined;
}

export function generateOpenApiDocument() {
  return generateSharedOpenApiDocument(
    httpsOrigin(process.env.BASE_URL) ??
      httpsOrigin(process.env.NEXTAUTH_URL) ??
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000'),
  );
}

export type OpenAPIDocument = ReturnType<typeof generateOpenApiDocument>;
