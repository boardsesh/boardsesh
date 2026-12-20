import { z } from 'zod';
import type { BackgroundJobFamilyModule } from './types';

const payload = z.object({ exportId: z.string().regex(/^[1-9]\d*$/) }).strict();

/** Only an export row ID crosses the queue; tokens and private recap data stay out. */
export const integrationExportFamily: BackgroundJobFamilyModule<z.infer<typeof payload>> = {
  name: 'integration-export',
  roles: ['maintenance-delivery'],
  payload,
  options: {
    expireInSeconds: 120,
    heartbeatSeconds: 30,
    deadlineSeconds: 3600,
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 300,
  },
  singletonKey: ({ exportId }) => exportId,
  async execute(context, request) {
    // Enqueueing imports the family registry; defer the service import to avoid
    // making queue initialization depend on the provider credential lifecycle.
    const { executeIntegrationExport } = await import('../../integrations/export-job');
    await executeIntegrationExport(context, BigInt(request.exportId));
  },
};
