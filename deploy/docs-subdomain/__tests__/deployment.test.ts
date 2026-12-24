import { GUIDE_SLUGS } from '../../../packages/shared/developer-docs/src/guides';
import { agentHeaders } from '../../../packages/docs/lib/agent-headers';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { desiredCloudflareState, DOCS_HOSTNAME, DOCS_PAGES_CNAME_TARGET } from '../../../infra/cloudflare/config';

type WorkflowJob = {
  needs?: string[];
  if?: string;
  environment?: string;
  'timeout-minutes'?: number;
  outputs?: Record<string, string>;
  steps?: {
    id?: string;
    name?: string;
    run?: string;
    uses?: string;
    env?: Record<string, string>;
    with?: Record<string, unknown>;
    'continue-on-error'?: boolean;
  }[];
};
const workflow = parse(
  readFileSync(resolve(import.meta.dirname, '../../../.github/workflows/production-deploy.yml'), 'utf8'),
) as { jobs: Record<string, WorkflowJob> };

describe('docs Pages deployment', () => {
  const deployJob = workflow.jobs['deploy-docs'];

  it('gates publishing on the docs target, static assets and the repository hold', () => {
    expect(deployJob.environment).toBe('Production');
    expect(deployJob.needs).toContain('sync-static-assets');
    expect(deployJob.needs).toContain('deploy-cloudflare');
    expect(deployJob.if).toContain('!cancelled()');
    expect(deployJob.if).toContain("needs.detect-changes.result == 'success'");
    expect(deployJob.if).toContain(
      "(needs.deploy-cloudflare.result == 'success' || needs.deploy-cloudflare.result == 'skipped')",
    );
    expect(deployJob.if).toContain("needs.detect-changes.outputs.docs_changed == 'true'");
    expect(deployJob.if).toContain("needs.sync-static-assets.result == 'success'");
    expect(deployJob.if).toContain("vars.DOCS_DEPLOY_HOLD == ''");
    const heldJob = workflow.jobs['notify-docs-held'];
    expect(heldJob.if).toContain("vars.DOCS_DEPLOY_HOLD != ''");
    expect(heldJob.if).toContain('!cancelled()');
    expect(heldJob.if).toContain("needs.detect-changes.result == 'success'");
    expect(heldJob.environment).toBe('Production');
    const heldCommands = heldJob.steps?.map((step) => step.run ?? '').join('\n') ?? '';
    expect(heldCommands).toContain('GITHUB_STEP_SUMMARY');
    expect(heldCommands).toContain('DISCORD_DEPLOY_WEBHOOK');
    expect(heldCommands).toContain('allowed_mentions: {parse: []}');
    expect(heldCommands).toContain('dispatch Production Deploy on main');
  });

  it('requires successful ownership provisioning before DNS changes and each publish', () => {
    const cloudflareSteps = workflow.jobs['deploy-cloudflare'].steps ?? [];
    const docsSteps = deployJob.steps ?? [];
    for (const [steps, nextCommand] of [
      [cloudflareSteps, 'vp run cf:apply -- --apply'],
      [docsSteps, 'wrangler@4 pages deploy'],
    ] as const) {
      const provisionIndex = steps.findIndex((step) => step.run === 'node scripts/ensure-docs-pages.mjs');
      const nextIndex = steps.findIndex((step) => step.run?.includes(nextCommand));
      expect(provisionIndex).toBeGreaterThan(-1);
      expect(nextIndex).toBeGreaterThan(provisionIndex);
      const provision = steps[provisionIndex];
      expect(provision['continue-on-error']).toBeUndefined();
      expect(provision.env).toEqual({
        CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
        CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
      });
    }
  });

  it('builds before publishing, includes the Pages files and keeps the Function outside the static directory', () => {
    const commands = deployJob.steps?.map((step) => step.run ?? '') ?? [];
    const buildIndex = commands.findIndex((command) => command.includes('vp run build:docs'));
    const publishIndex = commands.findIndex((command) => command.includes('wrangler@4 pages deploy'));
    expect(buildIndex).toBeGreaterThan(-1);
    expect(publishIndex).toBeGreaterThan(buildIndex);
    expect(commands[publishIndex]).toContain('--cwd "$GITHUB_WORKSPACE/deploy/docs-subdomain"');
    expect(commands[publishIndex]).toContain('--project-name=boardsesh-docs --branch=main');
    const preparations = commands.slice(buildIndex, publishIndex).join('\n');
    for (const filename of ['_headers', '_redirects', '_routes.json']) {
      expect(preparations).toContain(`deploy/docs-subdomain/${filename} packages/docs/out/${filename}`);
    }
    expect(preparations).not.toContain('out/functions');
  });

  it('reports docs failures and waits for docs before announcing success', () => {
    expect(workflow.jobs['notify-failure'].needs).toContain('deploy-docs');
    expect(workflow.jobs['notify-success'].needs).toContain('deploy-docs');
    expect(workflow.jobs['notify-success'].if).toContain("needs.deploy-docs.result == 'success'");
    expect(workflow.jobs['detect-changes'].outputs?.docs_changed).toBe('${{ steps.changes.outputs.docs }}');
  });

  it('manages only the docs CNAME and proxy state for this host', () => {
    expect(desiredCloudflareState.dnsRecords.find((record) => record.name === DOCS_HOSTNAME)).toEqual({
      management: 'full',
      name: 'docs.boardsesh.com',
      type: 'CNAME',
      content: DOCS_PAGES_CNAME_TARGET,
      ttl: 1,
      proxied: true,
    });
    expect(DOCS_PAGES_CNAME_TARGET).toBe('boardsesh-docs.pages.dev');
  });

  it('ships the exact agent headers for every Markdown guide and both indexes', () => {
    const contents = readFileSync(resolve(import.meta.dirname, '../_headers'), 'utf8');
    const blocks = new Map<string, Record<string, string>>();
    for (const section of contents.split(/\n\s*\n/)) {
      const lines = section.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'));
      if (!lines.length) {
        continue;
      }
      blocks.set(
        lines[0],
        Object.fromEntries(
          lines.slice(1).map((line) => {
            const separator = line.indexOf(':');
            return [line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim()];
          }),
        ),
      );
    }
    for (const slug of [...GUIDE_SLUGS, '']) {
      const paths = slug ? [`/developers/${slug}.md`] : ['/llms.txt', '/llms-full.txt'];
      for (const path of paths) {
        expect(blocks.get(path), path).toEqual(Object.fromEntries(new Headers(agentHeaders(slug))));
      }
    }
  });

  it('serves the search indexes as JSON so Cloudflare compresses them', () => {
    const headers = readFileSync(resolve(import.meta.dirname, '../_headers'), 'utf8');
    const search = headers.split(/\n\s*\n/).find((section) => /^\/api\/search\/\*$/m.test(section));
    expect(search).toMatch(/^\s+Content-Type: application\/json; charset=utf-8$/m);
  });

  it('caches only content-hashed Next chunks indefinitely', () => {
    const headers = readFileSync(resolve(import.meta.dirname, '../_headers'), 'utf8');
    const immutableSections = headers.split(/\n\s*\n/).filter((section) => section.includes('immutable'));
    expect(immutableSections).toHaveLength(1);
    expect(immutableSections[0]).toMatch(/^\/_next\/static\/\*/);
    expect(headers).toContain('X-Content-Type-Options: nosniff');
  });
});

describe('Docs resource-only recovery', () => {
  const recovery = parse(
    readFileSync(resolve(import.meta.dirname, '../../../.github/workflows/docs-pages-provision.yml'), 'utf8'),
  ) as {
    on: Record<string, unknown>;
    permissions: Record<string, string>;
    concurrency: { group: string; 'cancel-in-progress': boolean };
    jobs: Record<string, WorkflowJob>;
  };

  it('permits only a manual trusted-main Production provisioning job', () => {
    expect(Object.keys(recovery.on)).toEqual(['workflow_dispatch']);
    expect(Object.keys(recovery.jobs)).toEqual(['provision']);
    expect(recovery.permissions).toEqual({ contents: 'read' });
    expect(recovery.concurrency).toEqual({ group: 'docs-pages-provision', 'cancel-in-progress': false });
    const job = recovery.jobs.provision;
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
    expect(job.environment).toBe('Production');
    expect(job['timeout-minutes']).toBe(5);
    const checkout = job.steps?.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with).toEqual({ ref: '${{ github.sha }}', 'persist-credentials': false });
    const commands = job.steps?.filter((step) => step.run);
    expect(commands).toHaveLength(1);
    expect(commands?.[0].run).toBe('node scripts/ensure-docs-pages.mjs');
    expect(commands?.[0]['continue-on-error']).toBeUndefined();
    expect(commands?.[0].env).toEqual({
      CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
      CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
    });
  });
});

describe('docs deployment CI coverage', () => {
  const ciWorkflow = parse(readFileSync(resolve(import.meta.dirname, '../../../.github/workflows/ci.yml'), 'utf8')) as {
    jobs: Record<string, WorkflowJob>;
  };

  it('runs filesystem contracts for both docs-only and workflow-only pull requests', () => {
    const docsCommands = ciWorkflow.jobs['docs-build'].steps?.map((step) => step.run ?? '').join('\n') ?? '';
    expect(docsCommands).toContain('--project deploy-docs-subdomain');
    const deployGuard = ciWorkflow.jobs.guards.steps?.find((step) => step.id === 'deploy-config');
    expect(deployGuard?.run).toContain('--project deploy-docs-subdomain');
    expect(deployGuard?.run).toContain('scripts/__tests__/ensure-docs-pages.test.ts');
  });
});
