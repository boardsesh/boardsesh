import { isClimbers } from '../filed-by';
import type { ReviewClip } from '../review';
import type { Attempt } from '../types';
import { sameReview, type Filing, type Filings, type LabelledClip, type SureVideo } from './filings';

/** What one run filed, took back and could not file. In memory: `filings.ts` has what is written down. */
export class RunFilings {
  /** Those that a reading can still say something about, or did since this run was taken up. */
  private open = new Map<string, LabelledClip>();
  /** A check was done with them before this run was taken up. */
  private readonly settledBefore: ReadonlySet<string>;
  /** Sure, and could not be filed. Not tried again for as long as they stay the same. */
  private readonly unfit = new Map<string, ReviewClip>();

  /** Doubted at any time since this run was taken up. */
  private readonly told = new Set<string>();

  constructor(private all: Filings = new Map()) {
    this.settledBefore = new Set([...all].flatMap(([id, { isChecked }]) => (isChecked ? [id] : [])));
  }

  private set(id: string, filing: Filing) {
    this.all = new Map(this.all).set(id, filing);
  }

  get(id: string) {
    return this.all.get(id);
  }
  isFiled(id: string) {
    return this.all.get(id)?.isUndone === false;
  }
  filedIds() {
    return [...this.all.keys()].filter((id) => this.isFiled(id));
  }
  counts() {
    const all = [...this.all.values()];
    return {
      undone: all.filter(({ isUndone }) => isUndone).length,
      autoFiled: all.filter(({ by, isUndone }) => !isUndone && !isClimbers(by)).length,
    };
  }

  filed({ clip, save: { outcome }, by }: SureVideo) {
    if (outcome && !isClimbers(by)) {
      this.open.set(clip.id, { clip, outcome });
    }
    this.set(clip.id, { by, isUndone: false, isDoubted: false, isChecked: false });
  }
  /** As the archive has them now (`filedClips`). */
  lookedUp(filed: readonly LabelledClip[]) {
    const mine = filed.filter(({ clip: { id } }) => this.isFiled(id) && !this.settledBefore.has(id));
    this.open = new Map(mine.map((video) => [video.clip.id, video]));
  }
  toCheck() {
    return [...this.open.values()].filter(({ clip }) => this.isFiled(clip.id));
  }
  /** Answers the ones that no check was done with before. */
  checked(isDone: (clip: ReviewClip) => boolean): string[] {
    return this.toCheck().flatMap(({ clip }) => {
      const filing = this.all.get(clip.id);
      if (!filing || filing.isChecked || !isDone(clip)) {
        return [];
      }
      this.set(clip.id, { ...filing, isChecked: true });
      return [clip.id];
    });
  }
  /** Answers which of them were filed by this run. */
  takeBack(ids: readonly string[]): string[] {
    return ids.filter((id) => {
      const filing = this.all.get(id);
      if (filing) {
        this.set(id, { ...filing, isUndone: true, isDoubted: false });
      }
      return !!filing;
    });
  }

  /** Filed, and something that was found later speaks against the label. */
  doubted() {
    return [...this.all].flatMap(([id, { isUndone, isDoubted }]) => (isDoubted && !isUndone ? [id] : []));
  }
  /** Answers the ones that nobody doubted before. */
  doubt(speaksAgainst: (clip: ReviewClip, outcome: Attempt['outcome']) => boolean): string[] {
    const fresh: string[] = [];
    for (const [id, filing] of this.all) {
      const video = this.open.get(id);
      if (video && !filing.isUndone && !filing.isDoubted && speaksAgainst(video.clip, video.outcome)) {
        this.set(id, { ...filing, isDoubted: true });
        fresh.push(id);
      }
    }
    return fresh;
  }
  /** Whether one of these was never doubted before. Once for each, so that telling of it can't go round in circles. */
  isNews(doubted: readonly string[]) {
    const fresh = doubted.filter((id) => !this.told.has(id));
    fresh.forEach((id) => this.told.add(id));
    return fresh.length > 0;
  }
  /** `open`: without an answer of the climber since. */
  settle(open: ReadonlySet<string>) {
    for (const id of this.doubted()) {
      const filing = this.all.get(id);
      if (filing && !open.has(id)) {
        this.set(id, { ...filing, isDoubted: false });
      }
    }
  }

  cannotFile(clip: ReviewClip) {
    this.unfit.set(clip.id, clip);
  }
  isFit(clip: ReviewClip) {
    const before = this.unfit.get(clip.id);
    return !before || !sameReview(before, clip);
  }
  /** Something outside can have changed, so each is worth another try. */
  tryAllAgain() {
    this.unfit.clear();
  }
}
