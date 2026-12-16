/// <reference types="node" />

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAppStoreConnectJwt, decodePrivateKey } from './mobile-auto-version-bump.ts';
import { AppleAnalyticsClient } from './lib/apple-analytics-client.ts';
import { crashMonitorMarkdown, monitorAppleCrashes, type CrashMonitorOptions } from './lib/apple-crash-monitor.ts';

export function monitorArguments(args: string[]): CrashMonitorOptions & { output: string } {
  const options: CrashMonitorOptions & { output: string } = {
    appId: '6761350784',
    lookbackDays: 14,
    crashCountThreshold: 1,
    output: '.boardsesh/apple-crash-monitor/summary.json',
  };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--initialize-reports') {
      options.initializeReports = true;
      continue;
    }
    const setting = args[++index];
    if (!setting || setting.startsWith('--')) {
      throw new Error('Every monitor option requires a value.');
    }
    if (argument === '--app-id') {
      options.appId = setting;
    } else if (argument === '--out') {
      options.output = setting;
    } else if (argument === '--lookback-days') {
      options.lookbackDays = Number(setting);
    } else if (argument === '--crash-count-threshold') {
      options.crashCountThreshold = Number(setting);
    } else {
      throw new Error('Unknown crash monitor option.');
    }
  }
  return options;
}

function required(environment: NodeJS.ProcessEnv, name: string): string {
  const configured = environment[name]?.trim();
  if (!configured) {
    throw new Error(`Missing ${name}.`);
  }
  return configured;
}

export async function main(args = process.argv.slice(2), environment = process.env): Promise<number> {
  let output = '.boardsesh/apple-crash-monitor/summary.json';
  try {
    const options = monitorArguments(args);
    output = options.output;
    const token = createAppStoreConnectJwt({
      keyId: required(environment, 'APP_STORE_CONNECT_API_KEY_ID'),
      issuerId: required(environment, 'APP_STORE_CONNECT_ISSUER_ID'),
      privateKey: decodePrivateKey(required(environment, 'APP_STORE_CONNECT_API_KEY_BASE64')),
    });
    const result = await monitorAppleCrashes(new AppleAnalyticsClient(token), options);
    mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    const summary = crashMonitorMarkdown(result);
    if (environment.GITHUB_STEP_SUMMARY) {
      appendFileSync(environment.GITHUB_STEP_SUMMARY, summary);
    }
    console.log(`[apple-crashes] ${result.state}: ${result.message}`);
    console.log(`[apple-crashes] Aggregate summary: ${output}`);
    return result.failed ? 1 : 0;
  } catch {
    // Do not print arbitrary transport/crypto errors: signed URLs and key material
    // must not leak into public workflow logs. No report is a coverage failure.
    const failure = {
      state: 'configuration-error',
      failed: true,
      checkedAt: new Date().toISOString(),
      message: 'Crash monitoring could not start. Check the monitor arguments and configured ASC credentials.',
      reportedCrashes: null,
    };
    mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
    writeFileSync(output, `${JSON.stringify(failure, null, 2)}\n`, { mode: 0o600 });
    if (environment.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        environment.GITHUB_STEP_SUMMARY,
        `## Apple crash coverage\n\n**configuration-error**: ${failure.message}\n\nReported crashes: unknown.\n`,
      );
    }
    console.error(`[apple-crashes] ${failure.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().then((exitCode) => {
    process.exitCode = exitCode;
  });
}
