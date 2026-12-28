import type { MapSpec } from './manifest';

/** Keep the active reference visible beside the photo, even on a phone. */
export function buildGuide(container: HTMLElement, { geometry, references, lighting, ledPosition }: MapSpec) {
  const { boardWidth, boardHeight, holdTargets } = geometry;
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  const scale = Math.max(boardWidth, boardHeight) / 156;
  const inset = scale * 10;
  svg.setAttribute('viewBox', [-inset, -inset, boardWidth + 2 * inset, boardHeight + 2 * inset].join(' '));
  svg.setAttribute('aria-hidden', 'true');
  function circle(id: number, cx: number, cy: number) {
    const point = document.createElementNS(namespace, 'circle');
    point.setAttribute('cx', String(cx));
    point.setAttribute('cy', String(cy));
    const reference = references.includes(id);
    point.setAttribute('r', String((reference ? 4 : 1.2) * scale));
    point.setAttribute('fill', reference ? 'var(--ink)' : 'var(--quiet)');
    return point;
  }
  const markers = new Map<number, SVGCircleElement>();
  for (const { id, cx, cy } of holdTargets) {
    const point = circle(id, cx, cy);
    if (references.includes(id)) {
      markers.set(id, point);
    } else {
      svg.append(point);
    }
  }
  svg.append(...markers.values());
  const label = document.createElement('p');
  container.append(svg, label);
  return (step: number, manual: boolean) => {
    container.hidden = step >= 4;
    if (container.hidden) {
      return;
    }
    for (const [id, marker] of markers) {
      const current = id === references[step];
      marker.setAttribute('fill', current ? 'var(--lit)' : 'var(--ink)');
      marker.setAttribute('r', String((current ? 6 : 3) * scale));
    }
    container.setAttribute('aria-label', 'Reference hold #' + references[step]);
    if (manual || lighting !== 'point') {
      label.textContent = 'Tap the centre of the highlighted hold in your photo.';
    } else if (ledPosition === 'below') {
      label.textContent = 'Tap the LED hole below the highlighted hold in your photo.';
    } else if (ledPosition === 'inset') {
      label.textContent = 'Tap the LED in the highlighted hold in your photo.';
    } else {
      label.textContent = 'Tap the LED for the highlighted hold in your photo.';
    }
  };
}
