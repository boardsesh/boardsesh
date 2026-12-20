import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const VALID_DEBUG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MobilePlatform = 'ios' | 'android';

type JsonObject = Record<string, unknown>;

export interface ValidatedSourceMapArtifact {
  bundlePath: string;
  sourceMapPath: string;
  relativeBundlePath: string;
  relativeSourceMapPath: string;
  debugId: string;
}

interface DeclaredMetadataPath {
  absolutePath: string;
  extension: string;
  relativePath: string;
  type: 'asset' | 'bundle';
}

export function isJsonObject(input: unknown): input is JsonObject {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

export function parseJsonObject(filePath: string, label: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} is not valid JSON: ${reason}`);
  }
  if (!isJsonObject(parsed)) {
    throw new Error(`${label} must contain a JSON object.`);
  }
  return parsed;
}

function pathIsWithin(rootPath: string, candidatePath: string): boolean {
  const relativePath = relative(rootPath, candidatePath);
  return (
    relativePath === '' || (!relativePath.startsWith(`..${sep}`) && relativePath !== '..' && !isAbsolute(relativePath))
  );
}

export function existingPathWithin(rootPath: string, candidatePath: string, label: string): string {
  const realRootPath = realpathSync(rootPath);
  const realCandidatePath = realpathSync(candidatePath);
  if (!pathIsWithin(realRootPath, realCandidatePath)) {
    throw new Error(`${label} escapes ${realRootPath}: ${candidatePath}`);
  }
  return realCandidatePath;
}

function normalizeDeclaredPath(outputDir: string, declaredPath: string, label: string): string {
  if (
    !declaredPath ||
    isAbsolute(declaredPath) ||
    declaredPath.includes('\0') ||
    declaredPath.includes('\\') ||
    /^[a-z]:[/\\]/i.test(declaredPath)
  ) {
    throw new Error(`${label} is invalid: ${JSON.stringify(declaredPath)}.`);
  }
  const candidatePath = resolve(outputDir, declaredPath);
  if (!pathIsWithin(resolve(outputDir), candidatePath)) {
    throw new Error(`${label} escapes the output directory: ${declaredPath}.`);
  }
  const normalizedPath = relative(resolve(outputDir), candidatePath).split(sep).join('/');
  if (normalizedPath !== declaredPath) {
    throw new Error(`${label} must be a normalized relative path: ${declaredPath}.`);
  }
  return normalizedPath;
}

function assertRegularFileWithoutSymbolicLinks(outputDir: string, relativePath: string, label: string): string {
  let currentPath = outputDir;
  for (const pathSegment of relativePath.split('/')) {
    currentPath = join(currentPath, pathSegment);
    if (!existsSync(currentPath)) {
      throw new Error(`${label} does not exist in the output directory: ${relativePath}.`);
    }
    if (lstatSync(currentPath).isSymbolicLink()) {
      throw new Error(`${label} contains a symbolic link: ${relativePath}.`);
    }
  }
  if (!statSync(currentPath).isFile()) {
    throw new Error(`${label} is not a regular file: ${relativePath}.`);
  }
  return existingPathWithin(outputDir, currentPath, label);
}

function extensionFromExecutablePath(relativePath: string): 'js' | 'hbc' | null {
  if (relativePath.endsWith('.js')) {
    return 'js';
  }
  if (relativePath.endsWith('.hbc')) {
    return 'hbc';
  }
  return null;
}

function parseDeclaredMetadataPaths(
  outputDir: string,
  platformMetadata: JsonObject,
): { executablePaths: DeclaredMetadataPath[]; declaredMapPaths: Set<string>; allDeclaredPaths: Set<string> } {
  if (typeof platformMetadata.bundle !== 'string') {
    throw new Error('metadata.json has no platform bundle.');
  }
  if (!Array.isArray(platformMetadata.assets)) {
    throw new Error('metadata.json platform assets must be an array.');
  }

  const executablePaths: DeclaredMetadataPath[] = [];
  const declaredMapPaths = new Set<string>();
  const allDeclaredPaths = new Set<string>();
  const caseInsensitivePaths = new Map<string, string>();

  const addDeclaredPath = (relativePathInput: string, extension: string, type: 'asset' | 'bundle'): void => {
    const label = type === 'bundle' ? 'metadata.json bundle path' : 'metadata.json asset path';
    const relativePath = normalizeDeclaredPath(outputDir, relativePathInput, label);
    if (allDeclaredPaths.has(relativePath)) {
      throw new Error(`metadata.json declares a duplicate path: ${relativePath}.`);
    }
    const caseInsensitivePath = relativePath.toLocaleLowerCase('en-US');
    const collidingPath = caseInsensitivePaths.get(caseInsensitivePath);
    if (collidingPath) {
      throw new Error(`metadata.json paths collide: ${collidingPath} and ${relativePath}.`);
    }
    allDeclaredPaths.add(relativePath);
    caseInsensitivePaths.set(caseInsensitivePath, relativePath);

    const absolutePath = assertRegularFileWithoutSymbolicLinks(outputDir, relativePath, label);
    const executableExtension = extensionFromExecutablePath(relativePath);
    const declaresExecutable = extension === 'js' || extension === 'hbc';
    if (
      declaresExecutable !== Boolean(executableExtension) ||
      (executableExtension && extension !== executableExtension)
    ) {
      throw new Error(`metadata.json executable extension does not match its path: ${relativePath} (${extension}).`);
    }
    const declaresSourceMap = extension === 'map' || relativePath.endsWith('.map');
    if (declaresSourceMap && (extension !== 'map' || !relativePath.endsWith('.map'))) {
      throw new Error(`metadata.json source-map extension does not match its path: ${relativePath} (${extension}).`);
    }
    if (declaresExecutable && executableExtension) {
      executablePaths.push({ absolutePath, extension, relativePath, type });
    } else if (declaresSourceMap) {
      declaredMapPaths.add(relativePath);
    }
  };

  const bundleExtension = extensionFromExecutablePath(platformMetadata.bundle);
  if (!bundleExtension) {
    throw new Error(`metadata.json platform bundle must end in .js or .hbc: ${platformMetadata.bundle}.`);
  }
  addDeclaredPath(platformMetadata.bundle, bundleExtension, 'bundle');

  for (const [assetIndex, assetInput] of platformMetadata.assets.entries()) {
    if (!isJsonObject(assetInput) || typeof assetInput.path !== 'string' || typeof assetInput.ext !== 'string') {
      throw new Error(`metadata.json asset ${assetIndex} must contain string path and ext fields.`);
    }
    addDeclaredPath(assetInput.path, assetInput.ext, 'asset');
  }

  return { executablePaths, declaredMapPaths, allDeclaredPaths };
}

function readDebugId(sourceMapPath: string): string {
  const sourceMap = parseJsonObject(sourceMapPath, `Source map ${sourceMapPath}`);
  const camelCaseDebugId = sourceMap.debugId;
  const snakeCaseDebugId = sourceMap.debug_id;
  if (
    typeof camelCaseDebugId === 'string' &&
    typeof snakeCaseDebugId === 'string' &&
    camelCaseDebugId !== snakeCaseDebugId
  ) {
    throw new Error(`Source map has mismatched debugId and debug_id values: ${sourceMapPath}`);
  }
  const debugId = typeof camelCaseDebugId === 'string' ? camelCaseDebugId : snakeCaseDebugId;
  if (typeof debugId !== 'string' || !VALID_DEBUG_ID.test(debugId)) {
    throw new Error(`Source map has no valid Debug ID: ${sourceMapPath}`);
  }
  return debugId;
}

export function validateSourceMapOutput(
  mobileDirInput: string,
  outputDirInput: string,
  platform: MobilePlatform,
): ValidatedSourceMapArtifact[] {
  const mobileDir = realpathSync(resolve(mobileDirInput));
  const outputDir = resolve(outputDirInput);
  if (!existsSync(outputDir) || !statSync(outputDir).isDirectory()) {
    throw new Error(`Source-map output directory does not exist: ${outputDir}`);
  }
  if (lstatSync(outputDir).isSymbolicLink()) {
    throw new Error(`Refusing symbolic-link source-map output directory: ${outputDir}`);
  }
  const realOutputDir = existingPathWithin(mobileDir, outputDir, 'Source-map output directory');

  const metadataPath = join(realOutputDir, 'metadata.json');
  if (!existsSync(metadataPath) || !statSync(metadataPath).isFile()) {
    throw new Error(`Expo export metadata is missing: ${metadataPath}`);
  }
  if (lstatSync(metadataPath).isSymbolicLink()) {
    throw new Error(`Refusing symbolic-link metadata.json: ${metadataPath}`);
  }

  const metadata = parseJsonObject(metadataPath, 'metadata.json');
  if (metadata.version !== 0 || metadata.bundler !== 'metro') {
    throw new Error('metadata.json must be Expo Metro metadata version 0.');
  }
  if (!isJsonObject(metadata.fileMetadata)) {
    throw new Error('metadata.json must contain a fileMetadata object.');
  }
  const metadataPlatforms = Object.keys(metadata.fileMetadata);
  if (metadataPlatforms.length !== 1 || metadataPlatforms[0] !== platform) {
    throw new Error(
      `metadata.json must contain exactly the requested platform "${platform}"; found: ${metadataPlatforms.join(', ') || '(none)'}.`,
    );
  }
  const platformMetadata = metadata.fileMetadata[platform];
  if (!isJsonObject(platformMetadata)) {
    throw new Error(`metadata.json has no bundle for platform "${platform}".`);
  }
  const { executablePaths, declaredMapPaths, allDeclaredPaths } = parseDeclaredMetadataPaths(
    realOutputDir,
    platformMetadata,
  );
  const executablePathSet = new Set(executablePaths.map(({ relativePath }) => relativePath));
  for (const declaredMapPath of declaredMapPaths) {
    if (!executablePathSet.has(declaredMapPath.slice(0, -'.map'.length))) {
      throw new Error(`Metadata-declared source map has no matching executable: ${declaredMapPath}.`);
    }
  }

  // eoas delegates to Expo 57's external-map export. Metro names the
  // initial pair `<name>.js` + `<name>.js.map`; Hermes then changes both suffixes
  // to `<name>.hbc` + `<name>.hbc.map`. In either case the official Sentry
  // uploader groups the pair by the exact `${bundlePath}.map` convention.
  return executablePaths.map(({ absolutePath: bundlePath, relativePath: relativeBundlePath, type }) => {
    if (statSync(bundlePath).size === 0) {
      throw new Error(`Bundle is empty: ${bundlePath}`);
    }
    const relativeSourceMapPath = `${relativeBundlePath}.map`;
    if (allDeclaredPaths.has(relativeSourceMapPath) && !declaredMapPaths.has(relativeSourceMapPath)) {
      throw new Error(`Metadata path collides with the required source map: ${relativeSourceMapPath}.`);
    }
    if (!existsSync(join(realOutputDir, relativeSourceMapPath))) {
      const executableLabel = type === 'bundle' ? 'Primary OTA bundle' : 'Metadata-declared executable asset';
      throw new Error(
        `${executableLabel} requires an exact adjacent source map at ${relativeSourceMapPath}. ` +
          'The installed Sentry Expo uploader cannot safely group an independently named map.',
      );
    }
    const sourceMapPath = assertRegularFileWithoutSymbolicLinks(realOutputDir, relativeSourceMapPath, 'Source map');
    if (statSync(sourceMapPath).size === 0) {
      throw new Error(`Source map is empty: ${sourceMapPath}`);
    }
    const debugId = readDebugId(sourceMapPath);
    if (!readFileSync(bundlePath).includes(Buffer.from(debugId))) {
      throw new Error(`Bundle has no matching source-map Debug ID: ${relativeBundlePath}.`);
    }
    return {
      bundlePath,
      sourceMapPath,
      relativeBundlePath,
      relativeSourceMapPath,
      debugId,
    };
  });
}

/** Inventory every archived byte, including maps, assets and export metadata. */
export function hashSourceMapExport(outputDir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      const filename = join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error('Archived export contains a symbolic link.');
      }
      if (entry.isDirectory()) {
        visit(filename);
      } else if (entry.isFile()) {
        hashes[relative(outputDir, filename).split(sep).join('/')] = createHash('sha256')
          .update(readFileSync(filename))
          .digest('hex');
      } else {
        throw new Error('Archived export contains a non-regular entry.');
      }
    }
  };
  visit(outputDir);
  return hashes;
}
export function assertSourceMapExportHashes(outputDir: string, expected: unknown): void {
  if (
    !isJsonObject(expected) ||
    !Object.keys(expected).length ||
    Object.values(expected).some((hash) => typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash))
  ) {
    throw new Error('Retained receipt has no valid complete export hash manifest.');
  }
  const actual = hashSourceMapExport(outputDir);
  if (
    Object.keys(actual).length !== Object.keys(expected).length ||
    Object.entries(actual).some(([filename, hash]) => expected[filename] !== hash)
  ) {
    throw new Error('Retained export files differ from publication receipt.');
  }
}

export function stageValidatedArtifacts(artifacts: ValidatedSourceMapArtifact[], stagingDirectory: string): void {
  const stagedPaths = new Set<string>();
  for (const artifact of artifacts) {
    for (const [sourcePath, relativePath] of [
      [artifact.bundlePath, artifact.relativeBundlePath],
      [artifact.sourceMapPath, artifact.relativeSourceMapPath],
    ] as const) {
      const destinationPath = resolve(stagingDirectory, relativePath);
      if (!pathIsWithin(stagingDirectory, destinationPath) || stagedPaths.has(destinationPath)) {
        throw new Error(`Validated source-map staging path collides or escapes: ${relativePath}.`);
      }
      stagedPaths.add(destinationPath);
      mkdirSync(dirname(destinationPath), { recursive: true });
      copyFileSync(sourcePath, destinationPath);
    }
  }
}
