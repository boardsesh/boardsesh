import { readdirSync, readFileSync } from 'node:fs';
import * as generatedOperations from '@boardsesh/graphql/generated/graphql';
import { PLAYLIST_FIELDS } from '@boardsesh/graphql/operations';
import { listSyncPullDocuments } from '@boardsesh/offline-sync';
import { getIntrospectionQuery, parse, print } from 'graphql';
import { MAX_OPERATION_CHARACTERS, MAX_OPERATION_LINES, MAX_OPERATION_TOKENS } from '../../graphql/request-limits';

/**
 * Every operation our own clients send, read from where each of them keeps it.
 * An entry is the operation's name or file, and its text as it is sent.
 */
export type ShippedOperation = [name: string, source: string];

const PACKAGES = new URL('../../../../', import.meta.url);
const OPERATION_TEXT = /^\s*(query|mutation|subscription)\b/;

// Pull the body of a backtick-template `const NAME = \`...\`` out of a source
// file. Used to read mobile's documents without importing the mobile package
// (which pulls RN-only deps into the backend tests).
export function extractTemplateConst(source: string, constName: string): string {
  const match = source.match(new RegExp(`${constName}\\s*=\\s*\`([\\s\\S]*?)\``));
  if (!match?.[1]) {
    throw new Error(`Could not extract the ${constName} template literal`);
  }
  return match[1];
}

export function readMobileOperationsSource(): string {
  return readFileSync(new URL('mobile/src/lib/graphql/operations.ts', PACKAGES), 'utf-8');
}

/** Every operation string in `@boardsesh/graphql/operations/*`, also of modules its index leaves out. */
async function readSharedOperations(): Promise<ShippedOperation[]> {
  const moduleNames = readdirSync(new URL('shared/graphql/src/operations/', PACKAGES))
    .filter((fileName) => fileName.endsWith('.ts') && fileName !== 'index.ts')
    .map((fileName) => fileName.slice(0, -'.ts'.length));
  const operationsByModule = await Promise.all(
    moduleNames.map(async (moduleName) => {
      const exported = (await import(`@boardsesh/graphql/operations/${moduleName}`)) as Record<string, unknown>;
      return Object.entries(exported).flatMap(([name, source]): ShippedOperation[] =>
        typeof source === 'string' && OPERATION_TEXT.test(source) ? [[`${moduleName}.${name}`, source]] : [],
      );
    }),
  );
  return operationsByModule.flat();
}

function readMobileOperations(): ShippedOperation[] {
  const source = readMobileOperationsSource();
  const templates = new Map(
    [...source.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*(?:gql)?`([\s\S]*?)`/g)].map((match) => [
      match[1],
      match[2],
    ]),
  );
  templates.set('PLAYLIST_FIELDS', PLAYLIST_FIELDS);
  for (const [, name, literal] of source.matchAll(/export const (\w+) = (\d+);/g)) {
    templates.set(name, literal);
  }

  function resolveTemplate(template: string, resolving: Set<string> = new Set()): string {
    return template.replace(/\$\{(\w+)\}/g, (_placeholder, name: string) => {
      const replacement = templates.get(name);
      if (!replacement || resolving.has(name)) {
        throw new Error(`Unresolved mobile operation template: ${name}`);
      }
      return resolveTemplate(replacement, new Set([...resolving, name]));
    });
  }

  return [...templates]
    .filter(([, template]) => /^\s*(query|mutation|subscription)\b/m.test(template))
    .map(([name, template]) => [name, resolveTemplate(template)]);
}

function readOperationStrings(directory: URL): ShippedOperation[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry): ShippedOperation[] => {
    if (entry.name === '__tests__' || entry.name.includes('.test.')) {
      return [];
    }
    const sourceUrl = new URL(entry.name, directory);
    if (entry.isDirectory()) {
      return readOperationStrings(new URL(`${entry.name}/`, directory));
    }
    if (!/\.tsx?$/.test(entry.name)) {
      return [];
    }
    const source = readFileSync(sourceUrl, 'utf-8');
    return [...source.matchAll(/(['`])\s*((?:query|mutation|subscription)\s+[A-Z][\s\S]*?)\1/g)].map((match) => {
      const operation = match[2].replace(/\$\{(\w+)\}/g, (_placeholder, name: string) =>
        extractTemplateConst(source, name),
      );
      return [sourceUrl.pathname, operation];
    });
  });
}

function readControllerOperations(): ShippedOperation[] {
  return [
    '../embedded/projects/board-controller/src/main.cpp',
    '../embedded/projects/board-controller/src/gym/client.h',
    '../embedded/libs/graphql-ws-client/src/graphql_ws_client.cpp',
  ].flatMap((sourcePath) => {
    const source = readFileSync(new URL(sourcePath, PACKAGES), 'utf-8');
    // C++ concatenates adjacent string literals. Read the actual firmware
    // documents so expanding a controller selection cannot silently break it.
    return [...source.matchAll(/"(?:query|mutation|subscription) [A-Z][^"\n]*(?:"\s*"[^"\n]*)*"/g)].map(
      ([literal]): ShippedOperation => [sourcePath, literal.replace(/"\s*"/g, '').slice(1, -1)],
    );
  });
}

function readNativeIosOperations(): ShippedOperation[] {
  return ['SessionWebSocketManager.swift', 'LiveActivityModule.swift'].flatMap((fileName) => {
    const source = readFileSync(new URL(`mobile/modules/live-activity/ios/${fileName}`, PACKAGES), 'utf-8');
    return [...source.matchAll(/"""\s*((?:query|mutation|subscription) [\s\S]*?)"""/g)].map(
      (match): ShippedOperation => [fileName, match[1]],
    );
  });
}

export const sharedOperations = await readSharedOperations();
export const mobileOperations = readMobileOperations();
// Codegen does not collect plain fetch documents: the SSR readers, native
// device registration, the phone's outbox and the scheduler's jobs.
export const rawFetchOperations = [
  'web/app/',
  'mobile/src/notifications/',
  'shared/offline-sync/src/mutation-queue/',
  'scheduler/src/jobs/',
].flatMap((directory) => readOperationStrings(new URL(directory, PACKAGES)));
/** What the phone sends to fill its offline copy. The package builds these texts itself. */
export const syncPullOperations = listSyncPullDocuments().map(({ operationName, document }): ShippedOperation => [
  operationName,
  document,
]);
export const controllerOperations = readControllerOperations();
export const nativeIosOperations = readNativeIosOperations();

export const allShippedOperations: ShippedOperation[] = [
  // What GraphiQL and code generators send.
  ['introspection', getIntrospectionQuery()],
  ...Object.entries(generatedOperations).map(([name, document]): ShippedOperation => [name, print(document)]),
  ...sharedOperations,
  ...mobileOperations,
  ...rawFetchOperations,
  ...syncPullOperations,
  ...controllerOperations,
  ...nativeIosOperations,
];

/** Whether an operation's text is longer than half of what the server takes. */
export function isOverHalfOfALimit(source: string): boolean {
  return (
    source.length > MAX_OPERATION_CHARACTERS / 2 ||
    source.split('\n').length > MAX_OPERATION_LINES / 2 ||
    (parse(source).tokenCount ?? 0) > MAX_OPERATION_TOKENS / 2
  );
}
