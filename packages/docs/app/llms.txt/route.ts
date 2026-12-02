import { agentHeaders, agentIndex } from '../../lib/agent-documents';

export const dynamic = 'force-static';
export async function GET(): Promise<Response> {
  return new Response(await agentIndex(), { headers: agentHeaders() });
}
