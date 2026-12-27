import { useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useTranslation } from 'react-i18next';
import {
  addSticker,
  cardOf,
  changeSticker,
  MOST_TRIES,
  newSticker,
  removeSticker,
  shownDuring,
  stickersOf,
  type EditPart,
  type NewSticker,
  type Sticker,
  type StickerShow,
  type TextLook,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { hapticSelection } from '../../lib/haptics';
import type { EditPlayback } from '../video-post/edit-playback';
import type { VideoEditor } from '../video-post/use-video-edit';
import type { StageActions } from './EditorStage';
import { nudgeSticker } from './sticker-geometry';
import { useCardInPreview } from './use-card-in-preview';
import { usePartNames } from './use-part-names';
import { useStickerNames } from './use-sticker-names';

/** The ones that are on a video once at most, and need nothing more than a tap. */
export type PickedKind = 'board' | 'nameGrade' | 'flash' | 'send' | 'attempts';
/** What the climber sent it in when the logbook doesn't say. The buttons beside it are one tap away. */
const LIKELY_TRIES = 2;
const NO_WORDS: { text: string; look: TextLook } = { text: '', look: 'white' };

type EditorToolsInput = {
  editor: VideoEditor;
  playback: EditPlayback;
  /** From the logbook, or null. */
  tries: number | null;
  /** For a story: how it opens. */
  opensOn?: { chosen?: string };
};

const find = (edit: VideoEdit, id: string | null) => stickersOf(edit).find((sticker) => sticker.id === id) ?? null;

/** Which sticker is chosen, and everything that can be done to it. */
export function useEditorTools({ editor, playback, tries, opensOn }: EditorToolsInput) {
  const { t } = useTranslation('video');
  const { nameOf } = useStickerNames();
  const partNames = usePartNames();
  const { edit, read, change } = editor;
  const [chosenId, setChosen] = useState(opensOn?.chosen ?? null);
  /** The buttons that move it are out, in place of Options and Remove. */
  const [isAdjusting, setAdjusting] = useState(false);
  /** The sticker whose words are being written, or `new`. */
  const [writing, setWriting] = useState<string | null>(null);
  /** Counts drags, so each one is a step of its own to undo. */
  const drags = useRef(0);
  useCardInPreview(editor, playback);
  const chosen = find(edit, chosenId);
  const writer = find(edit, writing);
  const written = writer?.kind === 'text' ? writer.content : NO_WORDS;

  const say = (words: string) => AccessibilityInfo.announceForAccessibility(words);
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
    setAdjusting(false);
  };
  const choose = (id: string | null) => {
    const sticker = find(read(), id);
    if (!sticker) {
      letGo();
      return;
    }
    hapticSelection();
    setChosen(sticker.id);
    setAdjusting(false);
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
  /** Changes the chosen sticker. Steps with the same name in a row are undone together. */
  const changeChosen = (changes: Parameters<typeof changeSticker>[2], what: string) => {
    if (chosen) {
      change((now) => changeSticker(now, chosen.id, changes), `${what} ${chosen.id}`);
    }
  };
  const undo = () => {
    const part: EditPart | null = editor.undo();
    if (part) {
      hapticSelection();
      say(`${t('editor.undo')}, ${partNames[part]}`);
      setAdjusting(false);
    }
  };

  const stage: StageActions = {
    choose,
    grab: (id) => {
      if (playback.isPlaying) {
        playback.look(playback.playhead.get(), true);
      }
      const sticker = find(read(), id);
      if (sticker && id !== chosenId) {
        setChosen(id);
        setAdjusting(false);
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
      tap: (id) => latest.current.tap(id),
    }),
    [],
  );

  return {
    chosen,
    /** The chosen one is the board before the video. It fills the screen, so it can't be moved. */
    isCard: chosen?.content.show === 'before',
    /** The board before the video has no place to move to, so Options says no such thing. */
    isAdjusting: isAdjusting && chosen !== null && chosen.content.show !== 'before',
    adjust: setAdjusting,
    stageActions,
    /** Puts one on the video, or goes to the one that is there. */
    pick: (kind: PickedKind) => {
      const there = stickersOf(read()).find((sticker) => sticker.kind === kind);
      if (there) {
        choose(there.id);
      } else {
        add(kind === 'attempts' ? { kind, tries: tries ?? LIKELY_TRIES } : { kind });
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
        setAdjusting(false);
        showItsTime(timed, true);
      }
    },
    /** How long the board stays up before the video. The preview follows. */
    setCardLength: (beforeMs: number) => {
      hapticSelection();
      changeChosen({ beforeMs }, `length ${beforeMs}`);
    },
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
    undo,
  };
}

export type EditorTools = ReturnType<typeof useEditorTools>;
