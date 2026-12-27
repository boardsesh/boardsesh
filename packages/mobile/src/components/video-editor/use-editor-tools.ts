import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useTranslation } from 'react-i18next';
import {
  addSticker,
  cardOf,
  changeSticker,
  coverTime,
  layoutOf,
  MOST_TRIES,
  newSticker,
  removeSticker,
  shownDuring,
  stickersOf,
  withLayout,
  type EditPart,
  type NewSticker,
  type Sticker,
  type StickerShow,
  type TextLook,
  type VideoEdit,
  type VideoLayout,
} from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import type { EditorTab } from '../../lib/video-edit/editor-tabs';
import type { EditPlayback } from '../video-post/EditPanel';
import type { VideoEditor } from '../video-post/use-video-edit';
import type { StageActions } from './EditorStage';
import { nudgeSticker } from './sticker-geometry';
import { useCardInPreview } from './use-card-in-preview';
import { usePartNames } from './use-part-names';
import { useStickerNames } from './use-sticker-names';

/** What the first row under the video holds: the stickers to pick from, or buttons for the chosen one. */
export type StickerRow = 'pick' | 'emoji' | 'tries' | 'adjust' | 'length';
/** The ones that are on a video once at most, and need nothing more than a tap. */
export type PickedKind = 'board' | 'nameGrade' | 'flash' | 'send' | 'attempts';
/** What the climber sent it in when the logbook doesn't say. The buttons beside it are one tap away. */
const LIKELY_TRIES = 2;
const NO_WORDS: { text: string; look: TextLook } = { text: '', look: 'white' };

type EditorToolsInput = {
  editor: VideoEditor;
  playback: EditPlayback;
  aspect: number;
  tabs: readonly EditorTab[];
  /** From the logbook, or null. */
  tries: number | null;
  /** For a story: how it opens. */
  opensOn?: { tab: EditorTab; chosen?: string; row?: StickerRow; isWriting?: boolean };
};

const find = (edit: VideoEdit, id: string | null) => stickersOf(edit).find((sticker) => sticker.id === id) ?? null;
/** What a sticker opens: the board before the video its length, and any other the stickers there are. */
const rowOf = ({ content }: Sticker): StickerRow => (content.show === 'before' ? 'length' : 'pick');
/** A row for a sticker goes when the sticker does, and when it shows somewhere else. Undo does both. */
function rowFor(row: StickerRow, chosen: Sticker | null): StickerRow {
  if (!chosen) {
    return row === 'emoji' ? row : 'pick';
  }
  return (row === 'adjust' && rowOf(chosen) === 'length') || row === 'length' ? rowOf(chosen) : row;
}
const homeOf = ({ kind }: Sticker): EditorTab => (kind === 'text' ? 'text' : 'stickers');

/** Which tab is open, which sticker is chosen, and everything that can be done to it. */
export function useEditorTools({ editor, playback, aspect, tabs, tries, opensOn }: EditorToolsInput) {
  const { t } = useTranslation('video');
  const { nameOf } = useStickerNames();
  const partNames = usePartNames();
  const { edit, read, change } = editor;
  const [tab, setTab] = useState<EditorTab>(opensOn?.tab ?? tabs[0]);
  const [chosenId, setChosen] = useState(opensOn?.chosen ?? null);
  const [row, setRow] = useState<StickerRow>(opensOn?.row ?? 'pick');
  /** The sticker whose words are being written, or `new`. */
  const [writing, setWriting] = useState<string | null>(opensOn?.isWriting ? 'new' : null);
  /** Counts drags, so each one is a step of its own to undo. */
  const drags = useRef(0);
  const { look } = playback;
  const opensOnCover = useRef(tab === 'cover');
  useEffect(() => {
    // The climber can have put Cover first. Then the frame it is about has to be there from the start.
    if (opensOnCover.current) {
      opensOnCover.current = false;
      look(coverTime(read()), true);
    }
  }, [look, read]);
  const cardMs = useCardInPreview(tab, editor, playback);
  const chosen = find(edit, chosenId);
  const writer = find(edit, writing);
  const written = writer?.kind === 'text' ? writer.content : NO_WORDS;

  const say = (words: string) => AccessibilityInfo.announceForAccessibility(words);
  const goTo = (next: EditorTab) => {
    if (tabs.includes(next)) {
      setTab(next);
    }
  };
  /** Stands still at the start of when a sticker shows, unless it shows already. */
  const showItsTime = (sticker: Sticker, always = false) => {
    const { trim } = read();
    const { show } = sticker.content;
    const now = playback.playhead.get();
    if (show === 'before') {
      if (always || now >= trim.startMs) {
        playback.look(trim.startMs - (cardOf(read())?.ms ?? 0), true);
      }
      return;
    }
    const { startMs, endMs } = shownDuring(show, trim);
    if (always || now < startMs || now > endMs) {
      playback.look(startMs, true);
    }
  };
  const letGo = () => {
    setChosen(null);
    setRow('pick');
  };
  const choose = (id: string | null) => {
    const sticker = find(read(), id);
    if (!sticker) {
      letGo();
      return;
    }
    hapticSelection();
    goTo(homeOf(sticker));
    setChosen(sticker.id);
    setRow(rowOf(sticker));
    showItsTime(sticker);
  };
  /** False when there was no room for it. */
  const add = (made: NewSticker): boolean => {
    const added = newSticker(randomUUID(), made);
    const next = change((now) => addSticker(now, added), `add ${added.id}`);
    if (!find(next, added.id)) {
      return false;
    }
    choose(added.id);
    return true;
  };
  const openTab = (next: EditorTab) => {
    setTab(next);
    letGo();
    if (next === 'cover') {
      playback.look(coverTime(read()), true);
    }
  };
  /** Changes the chosen sticker. Steps with the same name in a row are undone together. */
  const changeChosen = (changes: Parameters<typeof changeSticker>[2], what: string) => {
    if (chosen) {
      change((now) => changeSticker(now, chosen.id, changes), `${what} ${chosen.id}`);
    }
  };
  const takeBack = (which: 'undo' | 'redo') => {
    const part: EditPart | null = editor[which]();
    if (!part) {
      return;
    }
    hapticSelection();
    say(`${t(`editor.${which}`)}, ${partNames[part]}`);
    if (part !== 'sound') {
      goTo(part);
    }
    setRow('pick');
  };
  const setLayout = (layout: VideoLayout, what: string) => void change((now) => withLayout(now, aspect, layout), what);

  const stage: StageActions = {
    choose,
    grab: (id) => {
      if (playback.isPlaying) {
        playback.look(playback.playhead.get(), true);
      }
      const sticker = find(read(), id);
      if (sticker && id !== chosenId) {
        goTo(homeOf(sticker));
        setChosen(id);
        setRow('pick');
      }
    },
    place: (id, place) => {
      drags.current += 1;
      change((now) => changeSticker(now, id, { place }), `drag ${drags.current}`);
    },
    nudge: (id, nudge) => {
      const next = change((now) => {
        const sticker = find(now, id);
        return sticker ? changeSticker(now, id, { place: nudgeSticker(sticker.content.place, nudge) }) : now;
      }, `nudge ${id}`);
      return find(next, id);
    },
    focus: (layout) => {
      drags.current += 1;
      setLayout(layout, `drag ${drags.current}`);
    },
    tap: (id) => {
      if (playback.isPlaying) {
        playback.toggle();
      } else if (id !== null) {
        // A second tap on words is to change them.
        if (id === chosenId && chosen?.kind === 'text') {
          setWriting(id);
        } else {
          choose(id);
        }
      } else if (chosen) {
        letGo();
      } else if (playback.canPlay) {
        playback.toggle();
      }
    },
  };
  // Fingers hold on to these, so they stay the same while everything around them changes.
  const latest = useRef(stage);
  latest.current = stage;
  const stageActions = useMemo<StageActions>(
    () => ({
      choose: (id) => latest.current.choose(id),
      grab: (id) => latest.current.grab(id),
      place: (id, place) => latest.current.place(id, place),
      nudge: (id, nudge) => latest.current.nudge(id, nudge),
      focus: (layout) => latest.current.focus(layout),
      tap: (id) => latest.current.tap(id),
    }),
    [],
  );

  return {
    tab,
    openTab,
    chosen,
    /** The chosen one is the board before the video. It fills the screen, so it can't be moved. */
    isCard: chosen?.content.show === 'before',
    /** How long the board shows before the video on this tab, 0 when it doesn't. */
    cardMs,
    row: rowFor(row, chosen),
    openRow: setRow,
    stageActions,
    /** Puts one on the video, or goes to the one that is there. */
    pick: (kind: PickedKind) => {
      const there = stickersOf(read()).find((sticker) => sticker.kind === kind);
      if (there) {
        choose(there.id);
      } else if (!add(kind === 'attempts' ? { kind, tries: tries ?? LIKELY_TRIES } : { kind })) {
        return;
      }
      if (kind === 'attempts') {
        setRow('tries');
      }
    },
    addEmoji: (emoji: string) => void add({ kind: 'emoji', emoji }),
    /** Counts from the newest number, because a held button calls this again and again. */
    changeTries: (by: 1 | -1) => {
      const next = change((now) => {
        const sticker = find(now, chosenId);
        return sticker?.kind === 'attempts'
          ? changeSticker(now, sticker.id, { tries: Math.min(MOST_TRIES, Math.max(1, sticker.content.tries + by)) })
          : now;
      }, `tries ${chosenId}`);
      const counted = find(next, chosenId);
      if (counted) {
        say(nameOf(counted));
      }
    },
    setShow: (show: StickerShow) => {
      if (chosen) {
        hapticSelection();
        changeChosen({ show }, `show ${show}`);
        const timed = { ...chosen, content: { ...chosen.content, show } } as Sticker;
        setRow(rowOf(timed));
        showItsTime(timed, true);
      }
    },
    /** How long the board stays up before the video. The preview follows. */
    setCardLength: (beforeMs: number) => {
      hapticSelection();
      changeChosen({ beforeMs }, `length ${beforeMs}`);
    },
    setLook: (look: TextLook) => changeChosen({ look }, `look ${look}`),
    remove: () => {
      if (chosen) {
        hapticSelection();
        change((now) => removeSticker(now, chosen.id), `remove ${chosen.id}`);
        say(t('editor.removed', { name: nameOf(chosen) }));
        letGo();
      }
    },
    /** What the page for words starts with, or null while it is closed. */
    words: writing === null ? null : written,
    write: () => setWriting(chosen?.kind === 'text' ? chosen.id : 'new'),
    stopWriting: () => setWriting(null),
    finishWriting: (text: string, look: TextLook) => {
      const there = find(read(), writing);
      const isBlank = text.trim() === '';
      setWriting(null);
      if (there && isBlank) {
        change((now) => removeSticker(now, there.id), `remove ${there.id}`);
        letGo();
      } else if (there) {
        change((now) => changeSticker(now, there.id, { text: text.trim(), look }), `write ${there.id}`);
      } else if (!isBlank) {
        add({ kind: 'text', text: text.trim(), look });
      }
    },
    setFit: (fit: VideoLayout['fit']) => {
      hapticSelection();
      setLayout({ ...layoutOf(read(), aspect), fit }, `fit ${fit}`);
    },
    setLayout,
    undo: () => takeBack('undo'),
    redo: () => takeBack('redo'),
  };
}

export type EditorTools = ReturnType<typeof useEditorTools>;
