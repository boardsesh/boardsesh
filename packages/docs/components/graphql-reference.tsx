import type { DocsLanguage } from '@boardsesh/docs-links';
import { typeDefs } from '@boardsesh/shared-schema/schema';
import { asMarkdown } from 'fumadocs-core/server';
import { GRAPHQL_LABELS } from '../lib/graphql-labels';
import { parseSchema } from '@boardsesh/web-api-docs/graphql';
import { GraphQLSchemaViewer } from './graphql-schema';

const schema = typeDefs.join('\n');
const sections = parseSchema(schema);
export function GraphQLReference({ lang }: { lang: DocsLanguage }) {
  if (asMarkdown()) {
    return `\n\n\`\`\`graphql\n${schema}\n\`\`\`\n\n`;
  }
  return <GraphQLSchemaViewer sections={sections} labels={GRAPHQL_LABELS[lang]} />;
}
