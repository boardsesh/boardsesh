import type { OperationItem } from 'fumadocs-openapi';
import { asMarkdown } from 'fumadocs-core/server';
import { openapi } from '../lib/openapi';
import { apiOperationDocument, apiOperations, operationSlug, type ApiDocumentId } from '../lib/api-operations';
import { OpenAPIPage } from './api-page.client';
import type { DocsLanguage } from '@boardsesh/docs-links';

export async function APIPage({ document, operations }: { document: ApiDocumentId; operations: OperationItem[] }) {
  const { bundled } = await openapi.getSchema(document);
  if (asMarkdown()) {
    return operations
      .map(({ method, path }) => {
        const operation = bundled.paths?.[path]?.[method];
        const operationDocument = apiOperationDocument(bundled, method, path);
        return `\n\n## ${method.toUpperCase()} ${path}\n\n${operation?.description ?? operation?.summary ?? ''}\n\n\`\`\`json\n${JSON.stringify(operationDocument, null, 2)}\n\`\`\`\n\n`;
      })
      .join('');
  }
  return <OpenAPIPage document={document} operations={operations} preloaded={{ docs: { [document]: bundled } }} />;
}

export async function ApiOperationIndex({ document, lang }: { document: ApiDocumentId; lang: DocsLanguage }) {
  const { bundled } = await openapi.getSchema(document);
  const operations = apiOperations(bundled);
  if (asMarkdown()) {
    return operations
      .map(
        ({ method, path, operation }) =>
          `- [${method.toUpperCase()} ${path}](https://docs.boardsesh.com/${lang}/api/${document}/operations/${operationSlug(method, path)}): ${operation.summary ?? ''}`,
      )
      .join('\n');
  }
  return (
    <ul>
      {operations.map(({ method, path, operation }) => (
        <li key={`${method}:${path}`}>
          <a href={`/${lang}/api/${document}/operations/${operationSlug(method, path)}`}>
            <code>
              {method.toUpperCase()} {path}
            </code>
            {operation.summary ? `: ${operation.summary}` : ''}
          </a>
        </li>
      ))}
    </ul>
  );
}
