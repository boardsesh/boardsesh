import { isClimbers } from '../filed-by';
import type { ReviewClip } from '../review';
import type { Attempt } from '../types';
import { sameReview, type Filing, type Filings, type SureVideo } from './filings';

/** What one run filed, took back and could not file. In memory: `filings.ts` has what is written down. */
export class RunFilings {
  /** As they were when this app filed them, for a reading that still comes in. */
  private readonly videos = new Map<string, SureVideo>();
  /** Sure, and could not be filed. Not tried again for as long as they stay the same. */
  private readonly unfit = new Map<string, ReviewClip>();

  constructor(private all: Filings = new Map()) {}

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

  filed(video: SureVideo) {
    this.videos.set(video.clip.id, video);
    this.set(video.clip.id, { by: video.by, isUndone: false, isDoubted: false });
  }
  /** Those that this app filed, as they were. */
  inMemory() {
    return [...this.videos.values()].filter(({ clip }) => this.isFiled(clip.id));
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
      const { clip, save } = this.videos.get(id) ?? {};
      const isOpen = !filing.isUndone && !filing.isDoubted && filing.by.label !== 'user';
      if (isOpen && clip && save?.outcome && speaksAgainst(clip, save.outcome)) {
        this.set(id, { ...filing, isDoubted: true });
        fresh.push(id);
      }
    }
    return fresh;
  }
  /** `open`: without an answer of the climber since. */
  settle(open: ReadonlySet<string>) {
    for (const id of this.doubted()) {
      const filing = this.all.get(id);
      if (filing && !open.has(id)) {
        this.videos.delete(id);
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
