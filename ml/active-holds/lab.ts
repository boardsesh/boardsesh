import {
  DEFAULT_THRESHOLD,
  detect,
  detectMapped,
  automaticHolds,
  holdName,
  scanSize,
  type Point,
  type Scan,
} from '@boardsesh/active-holds';
import type { Manifest } from './manifest';
import { buildGuide } from './reference-guide';
import { holdsFilter, mapScope, parseCatalogue, search, type Climb } from './search';

function byId<ElementType extends HTMLElement = HTMLElement>(id: string): ElementType {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error('Missing lab control ' + id);
  }
  return element as ElementType;
}

const button = (id: string) => byId<HTMLButtonElement>(id);
const canvas = byId<HTMLCanvasElement>('board');
const context = canvas.getContext('2d')!;
const grid = byId<HTMLInputElement>('grid');
const manual = byId<HTMLInputElement>('manual');
const threshold = byId<HTMLInputElement>('threshold');
const board = byId<HTMLSelectElement>('rows');
const upper = byId<HTMLSelectElement>('top');
const lower = byId<HTMLSelectElement>('bottom');
const filter = byId<HTMLTextAreaElement>('filter');
type Example = Manifest['examples'][number];
type Demo = Omit<Manifest, 'catalogue'> & { catalogue: Climb[] };
const demo = (globalThis as { activeHoldsDemo?: Demo }).activeHoldsDemo;
const rows = () => (board.value === '12' ? 12 : 18);
const map = demo?.map;
const guide = map && buildGuide(byId('guide'), map);
const mappedScope = map && mapScope(map);
const scope = () => mappedScope ?? rows();
const labelHold = (id: number) => (map ? '#' + id : holdName(id));
const cutoff = () => threshold.valueAsNumber / 100;

if (map && demo) {
  byId('intro').textContent = 'Match the lit holds · ' + demo.layout;
  byId('framing').textContent = 'Keep the four reference holds in view.';
  byId('row-settings').hidden = true;
  byId('instructions').textContent =
    'Use the four marked holds to line up your photo. Tap clockwise from the top left.';
}

type Edit = { anchors: Point[]; overrides: Map<number, boolean> };
const emptyEdit = (): Edit => ({ anchors: [], overrides: new Map() });
let edit = emptyEdit();
let undo: Edit[] = [];
let redo: Edit[] = [];
let pixels: ImageData | undefined;
let cells: Scan[] = [];
let automatic = new Set<number>();
let catalogue: Climb[] = [];
let isDemoPhoto = false;
let photoRequest = 0;
let catalogueRequest = 0;
let cursor: Point | undefined;

function showError(message = '') {
  byId('error').textContent = message;
  byId('error').hidden = !message;
}

function lit(cell: Scan) {
  return edit.overrides.get(cell.holdId) ?? automatic.has(cell.holdId);
}

// Draw on a fresh copy. Neither the grid nor the manual markers can become
// evidence on the next scan.
function draw() {
  if (!pixels) {
    return;
  }
  context.putImageData(pixels, 0, 0);
  const scale = canvas.width / canvas.getBoundingClientRect().width;
  function ring(x: number, y: number, radius: number, colour: string) {
    context.beginPath();
    context.arc(x, y, radius * scale, 0, Math.PI * 2);
    context.strokeStyle = '#000a';
    context.lineWidth = (radius > 3 ? 4 : 2) * scale;
    context.stroke();
    context.strokeStyle = colour;
    context.lineWidth = (radius > 3 ? 2 : 1) * scale;
    context.stroke();
  }

  if (!cells.length) {
    for (const [x, y] of edit.anchors) {
      ring(x, y, 7, '#9784ff');
    }
  }
  for (const cell of cells) {
    if (lit(cell)) {
      ring(cell.x, cell.y, 7, '#fbbf24');
    } else if (grid.checked) {
      ring(cell.x, cell.y, 1.75, '#fff9');
    }
  }
  if (cursor) {
    ring(cursor[0], cursor[1], 5, '#fff');
  }
}

function renderMatches(ids: number[]) {
  const summary = byId('summary');
  const list = byId('matches');
  list.replaceChildren();
  if (!catalogue.length) {
    summary.textContent = 'Load a JSON array of climbs from one layout. Each needs a uuid, name and frames.';
    return;
  }
  const source = catalogue === demo?.catalogue ? demo.layout : 'Catalogue';
  const size = catalogue.length === 1 ? '1 climb' : catalogue.length.toLocaleString() + ' climbs';
  const prefix = source + ' · ' + size;
  if (!ids.length) {
    summary.textContent = prefix + '. Select lit holds to search.';
    return;
  }
  const matches = search(catalogue, ids, scope());
  if (matches.length === 0) {
    summary.textContent = prefix + '. No climb includes every pick. Check the layout or remove a doubtful light.';
    return;
  }
  const exact = matches.filter((match) => match.exact).length;
  const count = matches.length === 1 ? '1 match' : matches.length.toLocaleString() + ' matches';
  summary.textContent = prefix + ' · ' + count + ' · ' + exact + ' exact by position';
  for (const match of matches.slice(0, 5)) {
    const item = document.createElement('li');
    item.textContent = match.name || match.uuid;
    const tag = document.createElement('span');
    if (match.exact) {
      tag.textContent = 'Exact';
      tag.className = 'exact';
    } else if (match.missing.length <= 3) {
      tag.textContent = '+ ' + match.missing.map(labelHold).join(', ');
    } else {
      tag.textContent = '+' + match.missing.length + ' more';
    }
    item.append(tag);
    list.append(item);
  }
}

function render() {
  automatic = manual.checked ? new Set() : automaticHolds(cells, cutoff());
  threshold.disabled = manual.checked;
  const names = map?.references.map(labelHold) ?? [
    'A' + upper.value,
    'K' + upper.value,
    'K' + lower.value,
    'A' + lower.value,
  ];
  const step = edit.anchors.length;
  guide?.(step, manual.checked);
  const prompt = byId('prompt');
  const hint = byId('hint');
  if (!pixels) {
    prompt.textContent = 'Start with a photo';
    hint.textContent = 'Choose a photo from your library or use your phone camera.';
  } else if (step < 4) {
    prompt.textContent = 'Tap ' + names[step] + ' · ' + (step + 1) + ' of 4';
    hint.textContent = map
      ? 'Follow the marked holds clockwise, starting at the top left.'
      : (manual.checked ? 'Tap the centre of ' : 'Tap the LED hole below ') +
        names[step] +
        '. Change the row numbers for a cropped photo.';
  } else if (manual.checked || !automatic.size) {
    prompt.textContent = manual.checked ? 'Pick by hand' : 'No clear LED pattern';
    hint.textContent = 'Tap the grid to pick holds manually. You can also try a clearer frame.';
  } else {
    prompt.textContent = isDemoPhoto ? 'Demo photo' : 'Review the lights';
    hint.textContent = 'Tap any grid point to add or remove a light. Yellow rings mark picks.';
  }
  byId('steps').replaceChildren(
    ...names.map((name, index) => {
      const item = document.createElement('li');
      item.textContent = (index < step ? '✓ ' : '') + name;
      if (step === index && pixels) {
        item.setAttribute('aria-current', 'step');
      }
      return item;
    }),
  );
  button('undo').disabled = undo.length === 0;
  button('redo').disabled = redo.length === 0;
  button('reset').disabled = step === 0;
  byId('grid-toggle').hidden = !cells.length;
  byId('review').hidden = !cells.length;
  byId('level').textContent = cutoff().toFixed(2);
  byId('copy-status').textContent = '';
  filter.hidden = true;
  const picks = cells.filter(lit);
  byId('count').textContent = String(picks.length);
  byId('picks').replaceChildren(
    ...picks.map((cell) => {
      const chip = document.createElement('button');
      chip.textContent = cell.name;
      const score = document.createElement('span');
      score.textContent = edit.overrides.has(cell.holdId) ? 'Manual' : cell.score.toFixed(2);
      chip.append(score);
      chip.setAttribute('aria-label', 'Remove ' + cell.name + ', ' + score.textContent);
      chip.onclick = () => toggle(cell);
      return chip;
    }),
  );
  const ids = picks.map((cell) => cell.holdId);
  filter.value = JSON.stringify(holdsFilter(ids, scope()));
  button('copy').disabled = !ids.length;
  renderMatches(ids);
  draw();
}

function commit(next: Edit, savePrevious = false) {
  let nextCells = cells;
  if (next.anchors.length < 4) {
    nextCells = [];
  } else if (pixels && next.anchors !== edit.anchors) {
    try {
      nextCells = map
        ? detectMapped(pixels, next.anchors, map.geometry, map.references, map.lighting)
        : detect(pixels, next.anchors, rows(), Number(upper.value), Number(lower.value));
      if (!nextCells.length) {
        throw new Error('No grid points in view. Check your corner taps.');
      }
    } catch (reason) {
      showError(reason instanceof Error ? reason.message : 'Check your corner taps.');
      return;
    }
  }
  if (savePrevious) {
    undo.push(edit);
    redo = [];
  }
  cells = nextCells;
  edit = next;
  showError();
  render();
}

function toggle(cell: Scan) {
  const overrides = new Map(edit.overrides);
  const checked = !lit(cell);
  const predicted = automatic.has(cell.holdId);
  if (checked === predicted) {
    overrides.delete(cell.holdId);
  } else {
    overrides.set(cell.holdId, checked);
  }
  commit({ anchors: edit.anchors, overrides }, true);
}

function pick(point: Point) {
  if (!cells.length) {
    commit({ anchors: [...edit.anchors, point], overrides: new Map() }, true);
    return;
  }
  let distance = (22 * canvas.width) / canvas.getBoundingClientRect().width;
  let closest: Scan | undefined;
  for (const cell of cells) {
    const gap = Math.hypot(point[0] - cell.x, point[1] - cell.y);
    if (gap < distance) {
      closest = cell;
      distance = gap;
    }
  }
  if (closest) {
    toggle(closest);
  }
}

canvas.onclick = (event) => {
  cursor = undefined;
  const rect = canvas.getBoundingClientRect();
  pick([
    ((event.clientX - rect.left) * canvas.width) / rect.width,
    ((event.clientY - rect.top) * canvas.height) / rect.height,
  ]);
};
canvas.onkeydown = (event) => {
  const move: Record<string, Point> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
  if (event.key === 'Enter' && cursor) {
    pick(cursor);
    return;
  }
  const delta = move[event.key];
  if (!delta) {
    return;
  }
  event.preventDefault();
  const [x, y] = cursor ?? [canvas.width / 2, canvas.height / 2];
  const units = event.shiftKey ? 24 : 1;
  cursor = [
    Math.max(0, Math.min(canvas.width - 1, x + delta[0] * units)),
    Math.max(0, Math.min(canvas.height - 1, y + delta[1] * units)),
  ];
  draw();
};
canvas.onblur = () => {
  cursor = undefined;
  draw();
};
button('undo').onclick = () => {
  const previous = undo.pop();
  if (previous) {
    redo.push(edit);
    commit(previous);
  }
};
button('redo').onclick = () => {
  const next = redo.pop();
  if (next) {
    undo.push(edit);
    commit(next);
  }
};
button('reset').onclick = () => commit(emptyEdit(), true);
threshold.oninput = render;
manual.onchange = () => align(Number(upper.value), Number(lower.value));
grid.onchange = draw;
window.addEventListener('resize', draw);

function align(top: number = rows(), bottom = 1) {
  const options = (start: number, end: number) =>
    Array.from({ length: end - start + 1 }, (_, index) => {
      const row = String(end - index);
      return new Option(row, row);
    });
  upper.replaceChildren(...options(2, rows()));
  lower.replaceChildren(...options(1, rows() - 1));
  upper.value = String(top);
  lower.value = String(bottom);
  undo = [];
  redo = [];
  commit(emptyEdit());
}

board.onchange = () => {
  catalogueRequest++;
  catalogue = [];
  align();
};
upper.onchange = () => align(Number(upper.value), Math.min(Number(upper.value) - 1, Number(lower.value)));
lower.onchange = () => align(Math.max(Number(upper.value), Number(lower.value) + 1), Number(lower.value));

async function loadPhoto(file?: File, example?: Example) {
  const request = ++photoRequest;
  const source = file ? URL.createObjectURL(file) : example?.image;
  if (!source || (!file && !source.startsWith('data:image/'))) {
    return;
  }
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    if (request !== photoRequest) {
      return;
    }
    const { width, height, toScanPoint } = scanSize(image.naturalWidth, image.naturalHeight);
    canvas.width = width;
    canvas.height = height;
    context.drawImage(image, 0, 0, width, height);
    pixels = context.getImageData(0, 0, width, height);
    canvas.hidden = false;
    byId('empty').hidden = true;
    cursor = undefined;
    threshold.value = String(Math.round(DEFAULT_THRESHOLD * 100));
    manual.checked = false;
    isDemoPhoto = !file;
    if (example && demo) {
      if (demo.rows) {
        board.value = String(demo.rows);
      }
      catalogue = demo.catalogue;
      catalogueRequest++;
      if ('top' in example) {
        align(example.top, example.bottom);
      } else {
        align();
      }
      const anchors = example.anchors.map(toScanPoint);
      commit({ anchors, overrides: new Map() }, true);
    } else {
      align();
    }
  } catch {
    if (request === photoRequest) {
      showError('Could not read this photo. Try a larger JPEG or PNG.');
    }
  } finally {
    if (file) {
      URL.revokeObjectURL(source);
    }
  }
}

function chooser(trigger: string, input: string, load: (file: File) => Promise<void>) {
  const picker = byId<HTMLInputElement>(input);
  button(trigger).onclick = () => picker.click();
  picker.onchange = () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (file) {
      void load(file);
    }
  };
}
chooser('open', 'photo', loadPhoto);
chooser('load', 'catalogue', async (file) => {
  const request = ++catalogueRequest;
  try {
    const text = await file.text();
    if (request !== catalogueRequest) {
      return;
    }
    catalogue = parseCatalogue(text, scope());
    showError();
    render();
  } catch (reason) {
    if (request !== catalogueRequest) {
      return;
    }
    catalogue = [];
    render();
    showError(reason instanceof Error ? reason.message : 'Could not read the climb catalogue.');
  }
});

button('copy').onclick = async () => {
  const json = filter.value;
  try {
    await navigator.clipboard.writeText(json);
    if (json === filter.value) {
      byId('copy-status').textContent = 'Copied hold filter.';
    }
  } catch {
    if (json !== filter.value) {
      return;
    }
    filter.hidden = false;
    filter.select();
    byId('copy-status').textContent = 'Copy the selected JSON.';
  }
};

align();
if (demo?.examples.length) {
  let next = 0;
  const openDemo = () => {
    const example = demo.examples[next];
    next = (next + 1) % demo.examples.length;
    void loadPhoto(undefined, example);
  };
  button('demo').hidden = false;
  if (demo.examples.length > 1) {
    button('demo').textContent = 'Next demo';
  }
  button('demo').onclick = openDemo;
  openDemo();
}
