import { CODE_SAMPLES, type CodeSampleId } from '@boardsesh/developer-docs';
import { asMarkdown } from 'fumadocs-core/server';
import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';

/** HTML and agent documents both read the same copyable request. */
export async function CodeSample({ id, title }: { id: CodeSampleId; title?: string }) {
  const code = CODE_SAMPLES[id];
  if (!code) {
    throw new Error(`Unknown developer code sample: ${id}`);
  }
  const language = id === 'tokenResponse' ? 'json' : 'sh';
  if (asMarkdown()) {
    return `\n\n\`\`\`${language}\n${code}\n\`\`\`\n\n`;
  }
  return <ServerCodeBlock code={code} lang={language} codeblock={{ title }} />;
}
