import { createElement, isValidElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { renderToMarkdown } from 'fumadocs-core/server';
import type { Document } from 'fumadocs-openapi';
import { generatePublicApiDocument } from '@boardsesh/public-api';
import { APIPage } from '../../components/api-page';
import { OpenAPIPage } from '../../components/api-page.client';
import { apiOperationDocument } from '../api-operations';

const schema = vi.hoisted(() => ({ getSchema: vi.fn() }));
vi.mock('../openapi', () => ({ openapi: schema }));
vi.mock('../../components/api-page.client', () => ({ OpenAPIPage: () => null }));

function object(input: unknown): Record<string, unknown> {
  expect(input).not.toBeNull();
  expect(typeof input).toBe('object');
  return input as Record<string, unknown>;
}

function resolveReference(document: unknown, reference: string): unknown {
  expect(reference.startsWith('#/')).toBe(true);
  return reference
    .slice(2)
    .split('/')
    .reduce<unknown>((current, key) => object(current)[key.replace(/~1/g, '/').replace(/~0/g, '~')], document);
}

function expectReferencesToResolve(document: unknown, current: unknown = document): void {
  if (Array.isArray(current)) {
    for (const item of current) {
      expectReferencesToResolve(document, item);
    }
  } else if (current && typeof current === 'object') {
    for (const [key, child] of Object.entries(current)) {
      if (key === '$ref' && typeof child === 'string') {
        expect(resolveReference(document, child)).toBeDefined();
      } else {
        expectReferencesToResolve(document, child);
      }
    }
  }
}

describe('standalone API Markdown contracts', () => {
  const document = generatePublicApiDocument() as unknown as Document;
  const operations = [{ method: 'post', path: '/v1/workouts' }] as const;

  beforeEach(() => schema.getSchema.mockResolvedValue({ bundled: document }));

  it('renders the actual workout request and its nested schema definitions', async () => {
    const markdown = await renderToMarkdown(
      createElement(APIPage, { document: 'partner', operations: [...operations] }),
    );
    const json = /```json\n([\s\S]*?)\n```/.exec(markdown)?.[1];
    expect(json).toBeDefined();
    const fragment: unknown = JSON.parse(json ?? 'null');
    const paths = object(object(fragment).paths);
    expect(Object.keys(paths)).toEqual(['/v1/workouts']);
    const operation = object(object(paths['/v1/workouts']).post);
    const request = object(object(object(object(operation.requestBody).content)['application/json']).schema);
    expect(request.$ref).toBe('#/components/schemas/CreateWorkout');
    const workout = object(resolveReference(fragment, String(request.$ref)));
    const fields = object(workout.properties);
    expect(fields.externalRef).toBeDefined();
    expect(fields.title).toBeDefined();
    const blockReference = object(object(fields.blocks).items).$ref;
    expect(blockReference).toBe('#/components/schemas/WorkoutBlock');
    expect(object(resolveReference(fragment, String(blockReference))).oneOf).toBeDefined();
    expectReferencesToResolve(fragment);
  });

  it('keeps inherited context, response components, security schemes and recursive references', () => {
    const contextual: Document = {
      openapi: '3.2.0',
      info: { title: 'Context', version: '1' },
      servers: [{ url: 'https://api.example.com' }],
      security: [{ bearer: [] }],
      components: {
        schemas: { Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' } } } },
        parameters: { id: { in: 'path', name: 'id', required: true, schema: { type: 'string' } } },
        headers: { trace: { schema: { type: 'string' } } },
        responses: {
          node: {
            description: 'Node',
            headers: { trace: { $ref: '#/components/headers/trace' } },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } },
          },
        },
        securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      },
      paths: {
        '/nodes/{id}': {
          summary: 'A node',
          servers: [{ url: 'https://nodes.example.com' }],
          parameters: [{ $ref: '#/components/parameters/id' }],
          get: { responses: { '200': { $ref: '#/components/responses/node' } } },
          delete: { responses: { '204': { description: 'Deleted' } } },
        },
      },
    };
    const fragment = apiOperationDocument(contextual, 'get', '/nodes/{id}');
    expect(fragment.servers).toEqual(contextual.servers);
    expect(fragment.security).toEqual(contextual.security);
    expect(fragment.components).toEqual(contextual.components);
    expect(fragment.paths?.['/nodes/{id}']?.parameters).toEqual(contextual.paths?.['/nodes/{id}']?.parameters);
    expect(fragment.paths?.['/nodes/{id}']?.servers).toEqual(contextual.paths?.['/nodes/{id}']?.servers);
    expect(fragment.paths?.['/nodes/{id}']?.delete).toBeUndefined();
    expectReferencesToResolve(fragment);
  });

  it('keeps the HTML renderer supplied with the original complete document', async () => {
    const rendered = await APIPage({ document: 'partner', operations: [...operations] });
    if (!isValidElement<{ preloaded: { docs: Record<string, Document> } }>(rendered)) {
      throw new Error('HTML API page did not return an element');
    }
    expect(rendered.type).toBe(OpenAPIPage);
    expect(rendered.props.preloaded.docs.partner).toBe(document);
  });
});
