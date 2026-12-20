import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

// Remove with the manifests once the last #7917 layer lands. Each entry
// pins one path and both blob IDs. Any subsequent growth is checked normally.
const reviewed = new Set();
for (const layer of [8519, 8520, 8515, 8525]) {
  const manifest = new URL(`./7917-reviewed-${layer}.txt`, import.meta.url);
  if (existsSync(manifest)) {
    for (const entry of readFileSync(manifest, 'utf8').split('\n')) {
      reviewed.add(entry);
    }
  }
}
const limit = 500;
const source =
  /\.(?:[mc]?[jt]sx?|swift|kts?|java|[cm]|mm|cc|cpp|cxx|h|hpp|rs|mc|py|rb|sh|bash|zsh|gs|gradle|podspec|sql|vert|frag|graphql|html|css|scss)$|(?:^|\/)(?:Dockerfile(?:\..+)?|Fastfile|Gemfile|Podfile|Makefile)$/i;

// Keep exclusions tied to output paths. Hand-written controller and generator code counts.
const outputs = [
  /^docs\//,
  /^packages\/board-controller\/esp32\/src\/config\/led_placement_map\.h$/,
  /^packages\/board-constants\/src\/hole-placements\.ts$/,
  /^packages\/backend\/src\/auth\/partner\/name-lookalike-table\.ts$/,
  /^packages\/db\/docker\/legacy-aurora-schema-stub\.sql$/,
  /^packages\/shared\/offline-sync\/src\/db\/migrations\.ts$/,
  /^packages\/mobile\/modules\/live-activity\/ios\/(?:BoardPlacementData|WoodsBoardData)\.swift$/,
  /(?:^|\/)generated\/|\.generated\.|\.xcframework\//,
  /^packages\/(?:db\/drizzle|backend\/src\/db\/migrations|web\/board-controller\/static|board-renderer\/wasm\/pkg)\//,
  /^embedded\/projects\/board-controller\/src\/gym\/provisioned_defaults\.h$/,
  /^packages\/mobile\/(?:src\/lib\/board-backgrounds-manifest\.ts|modules\/board-renderer\/ios\/include\/board_renderer\.h)$/,
  /^packages\/mobile\/modules\/climb-overlay-gpu\/.*\/(?:OverlayPacketLayout\.kt|ClimbOverlayPacketLayout\.swift)$/,
];

function inScope(path) {
  return (
    (source.test(path) || /^\.(?:vite-hooks|githooks)\/[^/]+$/.test(path)) &&
    !outputs.some((pattern) => pattern.test(path))
  );
}

function git(args, input) {
  return execFileSync('git', args, { input, maxBuffer: 128 * 1024 * 1024 });
}

function inventory() {
  return git(['ls-tree', '-rz', 'HEAD'])
    .toString()
    .split('\0')
    .flatMap((record) => {
      const tab = record.indexOf('\t');
      const path = record.slice(tab + 1);
      if (!record.startsWith('100') || !inScope(path)) {
        return [];
      }
      return [{ path, current: record.slice(0, tab).split(' ')[2] }];
    });
}

// Raw diff supplies both object IDs even for a partially staged edit. Git uses
// the empty tree automatically for --cached on an unborn branch.
function changes(base) {
  const range = base
    ? [
        git(['rev-parse', '--verify', '--end-of-options', base + '^{commit}'])
          .toString()
          .trim(),
        'HEAD',
      ]
    : ['--cached'];
  const records = git(['diff', '--raw', '--no-abbrev', '-z', '--find-renames', ...range, '--'])
    .toString()
    .split('\0');
  const files = [];
  for (let index = 0; records[index];) {
    const [oldMode, mode, previous, current, status] = records[index++].slice(1).split(' ');
    const oldPath = records[index++];
    const path = status.startsWith('R') ? records[index++] : oldPath;
    if (!mode.startsWith('100') || !inScope(path)) {
      continue;
    }
    const inherits = oldMode.startsWith('100') && inScope(oldPath);
    files.push({ path, current, previous: inherits ? previous : undefined });
  }
  return files;
}

// Keep the inventory bounded even in a large checkout. Batch responses are
// byte-framed, so Unicode and embedded newlines cannot shift the next header.
function lineCounts(files) {
  const ids = [...new Set(files.flatMap(({ previous, current }) => (previous ? [previous, current] : [current])))];
  const counts = new Map();
  for (let start = 0; start < ids.length; start += 256) {
    const batch = ids.slice(start, start + 256);
    const bytes = git(['cat-file', '--batch'], batch.join('\n') + '\n');
    let offset = 0;
    for (const id of batch) {
      const end = bytes.indexOf(10, offset);
      const [oid, type, size] = bytes.toString('ascii', offset, end).split(' ');
      if (oid !== id || type !== 'blob') {
        throw new Error('Expected Git blob ' + id);
      }
      const next = end + 1 + Number(size);
      let lines = Number(size) > 0 && bytes[next - 1] !== 10 ? 1 : 0;
      for (let cursor = end + 1; cursor < next; cursor++) {
        if (bytes[cursor] === 10) {
          lines++;
        }
      }
      counts.set(id, lines);
      offset = next + 1;
    }
  }
  return counts;
}

function diagnostic(level, path, message) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    const file = path
      .replaceAll('%', '%25')
      .replaceAll('\r', '%0D')
      .replaceAll('\n', '%0A')
      .replaceAll(':', '%3A')
      .replaceAll(',', '%2C');
    console.error(`::${level} file=${file}::${message}`);
  } else {
    console.error(`${level}: ${JSON.stringify(path)} — ${message}`);
  }
}

function main(args) {
  const report = args[0] === '--report';
  const compare = args[0] === '--base' && args[1];
  if (args.length && !(compare ? args.length === 2 : args.length === 1 && (report || args[0] === '--staged'))) {
    throw new Error('Expected --staged, --base REF or --report');
  }

  const files = report ? inventory() : changes(compare);
  const counts = lineCounts(files);
  const oversized = files.filter(({ current }) => counts.get(current) > limit);
  if (report) {
    let excess = 0;
    for (const { current, path } of oversized.sort((a, b) => counts.get(b.current) - counts.get(a.current))) {
      excess += counts.get(current) - limit;
      console.log(counts.get(current), JSON.stringify(path));
    }
    console.log(`${oversized.length} of ${files.length} files exceed ${limit} lines by ${excess} total lines.`);
    return;
  }

  let errors = 0;
  for (const { path, current, previous } of oversized) {
    const lines = counts.get(current);
    const before = counts.get(previous) ?? 0;
    const ceiling = Math.max(limit, before);
    const delta = lines - before;
    const change = previous
      ? `${before} → ${lines} lines (${delta > 0 ? '+' : ''}${delta})`
      : `New file, ${lines} lines`;
    const advice = 'Extract a cohesive responsibility, preserving behaviour and dependency direction. See AGENTS.md.';
    if (lines > ceiling && reviewed.has(JSON.stringify([path, previous, current]))) {
      diagnostic('warning', path, change + '. Reviewed #7917 change. Future edits inherit the new ceiling.');
    } else if (lines > ceiling) {
      errors++;
      diagnostic(
        'error',
        path,
        `${change}. Ceiling ${ceiling}. Reduce by at least ${lines - ceiling} lines. ${advice}`,
      );
    } else {
      diagnostic('warning', path, `${change}. Still above ${limit}. ${advice}`);
    }
  }
  const summary = `File length · ${files.length} checked, ${errors} blocked, ${oversized.length - errors} warning${oversized.length - errors === 1 ? '' : 's'}.`;
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  }
  if (oversized.length || process.env.GITHUB_ACTIONS) {
    console.log(summary);
  }
  if (errors) {
    process.exitCode = 1;
  }
}

try {
  main(process.argv.slice(process.argv[2] === '--' ? 3 : 2));
} catch (error) {
  console.error('File length check failed:', error.message);
  process.exitCode = 1;
}
