import { agentHeaders, agentIndex, docsLlms } from '../../lib/agent-documents';

export const dynamic = 'force-static';
export async function GET(): Promise<Response> {
  return new Response(`${await agentIndex()}\n\n${await docsLlms.full('en')}`, { headers: agentHeaders() });
}
