import { describe, expect, it } from 'vite-plus/test';
import { generateOpenApiDocument } from '@boardsesh/web-api-docs';
import { projectPublicRestDocument } from '../public-rest';

describe('public REST documentation boundary', () => {
  it('publishes only public read paths, without cookie authentication or internal tags', () => {
    const document = projectPublicRestDocument(generateOpenApiDocument());
    expect(Object.keys(document.paths ?? {}).length).toBeGreaterThan(0);
    for (const path of Object.keys(document.paths ?? {})) {
      expect(path).toMatch(/^\/api\/v1\//);
    }
    for (const path of [
      '/api/auth/register',
      '/api/auth/verify-email',
      '/api/auth/resend-verification',
      '/api/internal/profile',
      '/api/internal/profile/{userId}',
      '/api/internal/ws-auth',
    ]) {
      expect(document.paths?.[path]).toBeUndefined();
    }
    expect(document.security).toBeUndefined();
    expect(document.components?.securitySchemes?.session).toBeUndefined();
    for (const tag of ['Authentication', 'User Profile', 'WebSocket']) {
      expect(document.tags?.map((item) => item.name)).not.toContain(tag);
    }
    for (const pathItem of Object.values(document.paths ?? {})) {
      expect(Object.keys(pathItem ?? {}).filter((key) => ['post', 'put', 'patch', 'delete'].includes(key))).toEqual([]);
    }
  });
  it('preserves www’s complete generator contract and the public operation definitions', () => {
    const complete = generateOpenApiDocument();
    const before = JSON.stringify(complete);
    const publicDocument = projectPublicRestDocument(complete);
    expect(JSON.stringify(complete)).toBe(before);
    expect(complete.paths?.['/api/auth/register']).toBeDefined();
    expect(complete.paths?.['/api/internal/ws-auth']).toBeDefined();
    expect(complete.components?.securitySchemes?.session).toBeDefined();
    for (const [path, definition] of Object.entries(publicDocument.paths ?? {})) {
      expect(definition).toEqual(complete.paths?.[path]);
    }
  });
});
