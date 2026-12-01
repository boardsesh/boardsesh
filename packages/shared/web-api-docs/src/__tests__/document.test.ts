import { describe, expect, it, vi } from 'vite-plus/test';
import { generateOpenApiDocument } from '../generate-openapi';

describe('portable web REST documentation', () => {
  it('uses the explicit server origin and ignores deployment environment', () => {
    vi.stubEnv('BASE_URL', 'https://unexpected.example');
    try {
      expect(generateOpenApiDocument().servers?.[0].url).toBe('https://www.boardsesh.com');
      expect(generateOpenApiDocument('https://preview.example').servers?.[0].url).toBe('https://preview.example');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps public reads and cookie-authenticated operations in the same contract', () => {
    const document = generateOpenApiDocument();
    expect(document.paths['/api/v1/{board_name}/grades']?.get).toBeDefined();
    expect(document.paths['/api/internal/profile']?.get).toBeDefined();
    expect(document.components?.securitySchemes?.session).toMatchObject({ type: 'apiKey', in: 'cookie' });
  });
});
