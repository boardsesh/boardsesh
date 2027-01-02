import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOARD_CARD_MENU_SYSTEM_ICONS } from '../board-discovery/board-card-menu';
import { ACTION_ICONS } from '../comments/comment-actions';
import { iconMap, type IconName } from '../icon-map';

// Vitest cannot `require` the XML vectors, so the table is read as source.
const MOBILE_ROOT = resolve(__dirname, '../../..');
const tableSource = readFileSync(join(MOBILE_ROOT, 'src/components/AppMenu.icons.android.ts'), 'utf8').split(
  'MENU_ROW_ICONS:',
)[1];
const iconFileBySymbol = new Map(
  [...tableSource.matchAll(/^ {2}'?([\w.]+)'?:\s+require\('\.\.\/\.\.\/([^']+)'\)/gm)].map(([, symbol, file]) => [
    symbol,
    file,
  ]),
);

const sourceFiles = ['src', 'app']
  .flatMap((folder) =>
    readdirSync(join(MOBILE_ROOT, folder), { recursive: true, encoding: 'utf8' }).map((file) => join(folder, file)),
  )
  .filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.stories\./.test(file))
  .map((file) => ({ file, source: readFileSync(join(MOBILE_ROOT, file), 'utf8') }));

const isIconName = (name: string): name is IconName => name in iconMap;

/** Every symbol a menu names: `systemIcon: '…'`, `systemIcon: iconMap.x.ios`, and a `row(label, '…')` helper's. */
function symbolsNamedIn(source: string): string[] {
  if (!source.includes('systemIcon')) {
    return [];
  }
  const literalsIn = (expressions: RegExp, literal: RegExp) =>
    [...source.matchAll(expressions)].flatMap(([, expression]) =>
      [...expression.matchAll(literal)].map(([, symbol]) => symbol),
    );
  const symbols = [
    ...literalsIn(/systemIcon: ([^,}]+)/g, /(?:^|[?:] )'([a-z][\w.]+)'/g),
    ...literalsIn(/\brow\((.*)$/gm, /, '([a-z][\w.]+)'/g),
  ];
  const mapped = [...source.matchAll(/iconMap(?:\.(\w+)|\['([^']+)'\])\.ios/g)]
    .map(([, dotted, quoted]) => dotted ?? quoted)
    .filter(isIconName)
    .map((name) => iconMap[name].ios);
  return [...symbols, ...mapped];
}

describe('MENU_ROW_ICONS', () => {
  it('reads the whole table, and every icon it names is a file', () => {
    expect(iconFileBySymbol.size).toBe(tableSource.match(/require\(/g)?.length);
    const missing = [...iconFileBySymbol.values()].filter((file) => !existsSync(join(MOBILE_ROOT, file)));
    expect(missing).toEqual([]);
  });

  it('has an icon for every climb action', () => {
    const climbMenuSource = readFileSync(join(MOBILE_ROOT, 'src/components/climb-actions/climb-menu-items.ts'), 'utf8');
    const names = [...climbMenuSource.matchAll(/'([\w.]+)',\s*(?:accentColor|successColor)/g)].map(([, name]) => name);
    expect(names).toContain('queue.next');
    const missing = names.filter((name) => !isIconName(name) || !iconFileBySymbol.has(iconMap[name].ios));
    expect(missing).toEqual([]);
  });

  it('has an icon for every other symbol a menu names', () => {
    const named = [
      ...Object.values(BOARD_CARD_MENU_SYSTEM_ICONS),
      ...Object.values(ACTION_ICONS),
      ...sourceFiles.flatMap(({ source }) => symbolsNamedIn(source)),
    ];
    expect(named).toEqual(expect.arrayContaining(['trash', 'star.slash', 'building.2', iconMap['open.external'].ios]));
    expect([...new Set(named)].filter((symbol) => !iconFileBySymbol.has(symbol))).toEqual([]);
  });
});
