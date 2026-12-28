import { findPanelEdges, locateBoard, type PixelImage } from '@boardsesh/active-holds';
import { mapPoint, squareToQuad } from '@boardsesh/spray-wall-geometry';
import type { BoardHoldTarget } from '../create-board-holds';
import { isSoundLineUp, type LineUp, type Point } from './board-line-up';
import { cornerHolds, mainPanelHeight } from './corner-holds';
import type { LitHoldTarget } from './lit-targets';

type Guess = { lineUp: LineUp; confident: boolean; score: number };

// Physical top left of the common 144 × 144 panel in catalogue units.
function origin({ boardName, layoutId }: LitHoldTarget['board']['config']): Point {
  if (boardName === 'kilter' && layoutId === 1) {
    return [0, 156];
  }
  if (boardName === 'tension' && layoutId === 9) {
    return [-24, 156];
  }
  return [-72, 144];
}

// The training coordinates describe the full layout. Different sizes,
// sets and crops all occupy different parts of that same plane.
export function layoutPoint(target: LitHoldTarget, { id, cx, cy }: BoardHoldTarget): Point {
  if (target.rows) {
    return [(((id - 1) % 11) + 0.5) / 11, 1 - (Math.floor((id - 1) / 11) + 0.5) / target.rows];
  }
  const [left, top] = origin(target.board.config);
  const { edgeLeft, edgeRight, edgeTop, edgeBottom, boardWidth, boardHeight } = target.geometry;
  const x = edgeLeft + (cx * (edgeRight - edgeLeft)) / boardWidth;
  const y = edgeTop - (cy * (edgeTop - edgeBottom)) / boardHeight;
  return [(x - left) / 144, (top - y) / 144];
}

function handles(
  target: LitHoldTarget,
  holds: BoardHoldTarget[],
  project: (hold: BoardHoldTarget) => Point,
  aspect: number,
): LineUp | null {
  const { boardName, layoutId } = target.board.config;
  const visible = holds.filter((hold) => {
    const [x, y] = project(hold);
    return x >= 0.025 && x <= 0.975 && y >= 0.025 && y <= aspect - 0.025;
  });
  if (visible.length < 4) {
    return null;
  }
  const corners = cornerHolds({ ...target.geometry, holdTargets: visible }, boardName, layoutId);
  const lineUp: LineUp = { board: [], frame: [] };
  for (const [[x, y]] of corners.choices) {
    const anchor = visible.find(({ cx, cy }) => cx === x && cy === y);
    if (!anchor) {
      return null;
    }
    lineUp.board.push([x, y]);
    lineUp.frame.push(project(anchor));
  }
  return isSoundLineUp(lineUp) ? lineUp : null;
}

export async function autoLineUp(image: PixelImage, target: LitHoldTarget, signal: AbortSignal): Promise<Guess | null> {
  if (signal.aborted) {
    return null;
  }
  const { boardName, layoutId } = target.board.config;
  const { boardWidth, holdTargets, boardHeight } = target.geometry;
  const bottom = mainPanelHeight(target.geometry, boardName, layoutId);
  const holds = holdTargets.filter(({ cy }) => bottom === boardHeight || cy < bottom);
  const { width, height } = image;
  if (holds.length < 4 || width < 32 || height < 32) {
    return null;
  }

  // Give the scrubber, board picker and Back button a turn during inference.
  let deadline = performance.now() + 12;
  const pause = () => {
    if (signal.aborted) {
      throw new Error('Alignment cancelled');
    }
    if (performance.now() < deadline) {
      return null;
    }
    return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => {
      if (signal.aborted) {
        throw new Error('Alignment cancelled');
      }
      deadline = performance.now() + 12;
    });
  };
  const installed = holds.map((hold) => layoutPoint(target, hold));
  const match = await locateBoard(image, `${boardName}-${layoutId}`, pause, installed).catch((error: unknown) => {
    if (signal.aborted) {
      return null;
    }
    throw error;
  });
  if (signal.aborted || match === null) {
    return null;
  }
  if (match === undefined) {
    // MoonBoard's artwork includes the row and column labels around the panel.
    const panelPoint = (hold: BoardHoldTarget): Point =>
      target.rows ? layoutPoint(target, hold) : [hold.cx / boardWidth, hold.cy / bottom];
    const locations = holds.map((hold) => {
      const [cx, cy] = panelPoint(hold);
      return { id: hold.id, cx, cy };
    });
    const panel = findPanelEdges(image, { boardWidth: 1, boardHeight: 1, holdTargets: locations });
    if (!panel) {
      return null;
    }
    const plane = squareToQuad(panel.quad);
    const lineUp = handles(
      target,
      holds,
      (hold) => {
        const [x, y] = mapPoint(plane, ...panelPoint(hold));
        return [x / width, y / width];
      },
      height / width,
    );
    return lineUp && { lineUp, confident: false, score: panel.score };
  }
  const scale = Math.max(width, height) / width;
  const project = (hold: BoardHoldTarget): Point => {
    const [x, y] = mapPoint(match.fit, ...layoutPoint(target, hold));
    return [x * scale, y * scale];
  };
  // Extensions beyond the trained square (e.g. 12×14 and 16×12) share
  // its plane. Anchor inside that square and ask about visible extensions.
  let extended = false;
  const verified = holds.filter((hold, index) => {
    const [u, v] = installed[index];
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      return true;
    }
    const [x, y] = project(hold);
    if (x > 0 && x < 1 && y > 0 && y < height / width) {
      extended = true;
    }
    return false;
  });
  const lineUp = handles(target, verified, project, height / width);
  return lineUp && { lineUp, confident: match.confident && !extended, score: match.score };
}
