import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseBootProbeArgs, runBootProbeWorker, runIosBootProbe, type BootPhase } from './lib/ios-boot-probe';

export async function main(args: readonly string[]): Promise<void> {
  if (args[0] === '--worker') {
    if (args.length !== 3 || !process.send || !process.connected || !['boot', 'bootstatus'].includes(args[1])) {
      throw new Error('invalid-worker-entry');
    }
    await runBootProbeWorker(args[1] as BootPhase, args[2]);
    return;
  }
  const summary = await runIosBootProbe(parseBootProbeArgs(args));
  console.log(JSON.stringify({ stage: 'ios-boot-probe', status: summary.status, scope: summary.scope }));
  if (summary.status !== 'passed') {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(() => {
    console.error(JSON.stringify({ stage: 'ios-boot-probe', status: 'failed', category: 'setup-or-worker-failure' }));
    process.exitCode = 1;
  });
}
