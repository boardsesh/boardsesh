import type { TaskStoryArt } from './task-progress-art';
import type { TaskRowProps } from '../../components/task-progress/TaskRow';
import type { TaskActionKind } from '../../components/task-progress/types';

export type TaskStoryRow = TaskRowProps & { id: string };

export type TaskStoryLanguage = 'en' | 'de';

const noop = () => {};
const action = (kind: TaskActionKind, label: string) => ({ kind, label, onPress: noop });

const COPY = {
  en: {
    posting: 'Posting 3 videos',
    importing: 'Importing 12 videos',
    checking: 'Checking your videos',
    board: 'Kilter Board Original 12 x 12',
    logbook: 'Copying your Kilter logbook',
    holds: 'Finding holds',
    making: 'Making your video',
    posted: 'Posted 3 videos',
    queued: '3 ahead of you',
    postingStatus: '2 of 3',
    unpacking: 'Unpacking climbs',
    wifi: 'Waiting for Wi-Fi',
    signal: 'Waiting for signal',
    system: 'Paused. Open Boardsesh to finish.',
    paused: 'Paused',
    stopped: 'Stopped',
    done: 'Posted',
    downloading: 'Downloading · 42%',
    importingStatus: '3 of 12',
    failed: "Didn't upload",
    stop: 'Stop download',
    stopPosting: 'Stop posting',
    pause: 'Pause posting',
    resume: 'Resume download',
    retry: 'Try again',
    clear: 'Clear',
    watch: 'Watch',
  },
  de: {
    posting: 'Videos werden gepostet',
    importing: '12 Videos werden importiert',
    checking: 'Deine Videos werden geprüft',
    board: 'Kilter Board Original 12 x 12',
    logbook: 'Dein Kilter-Logbuch wird kopiert',
    holds: 'Griffe werden gesucht',
    making: 'Dein Video wird erstellt',
    posted: '3 Videos gepostet',
    queued: '3 vor dir',
    postingStatus: '2 von 3',
    unpacking: 'Routen werden entpackt',
    wifi: 'Warten auf WLAN',
    signal: 'Warten auf Empfang',
    system: 'Pausiert. Öffne Boardsesh, um fertigzustellen.',
    paused: 'Pausiert',
    stopped: 'Angehalten',
    done: 'Gepostet',
    downloading: 'Wird geladen · 42 %',
    importingStatus: '3 von 12',
    failed: 'Nicht hochgeladen',
    stop: 'Download stoppen',
    stopPosting: 'Posten stoppen',
    pause: 'Posten pausieren',
    resume: 'Download fortsetzen',
    retry: 'Erneut versuchen',
    clear: 'Entfernen',
    watch: 'Ansehen',
  },
} as const;

/** The eight states, one row each. */
export function taskStateRows(art: TaskStoryArt, language: TaskStoryLanguage = 'en'): TaskStoryRow[] {
  const copy = COPY[language];
  return [
    { id: 'queued', title: copy.holds, status: copy.queued, state: 'queued', progress: null, glyph: 'photo' },
    {
      id: 'known',
      title: copy.posting,
      status: copy.postingStatus,
      state: 'running',
      progress: 0.6,
      art: art.still(0),
      ring: true,
      action: action('pause', copy.pause),
    },
    {
      id: 'unknown',
      title: copy.board,
      status: copy.unpacking,
      state: 'running',
      progress: null,
      art: art.board,
      action: action('stop', copy.stop),
    },
    {
      id: 'waiting',
      title: copy.importing,
      status: copy.wifi,
      state: 'waiting',
      progress: 0.25,
      art: art.still(1),
      ring: true,
      action: action('stop', copy.stopPosting),
    },
    {
      id: 'system',
      title: copy.checking,
      status: copy.system,
      state: 'pausedSystem',
      progress: 0.5,
      art: art.still(2),
      ring: true,
    },
    {
      id: 'user',
      title: copy.board,
      status: copy.paused,
      state: 'pausedUser',
      progress: 0.42,
      art: art.board,
      action: action('resume', copy.resume),
    },
    {
      id: 'failed',
      title: copy.making,
      status: copy.stopped,
      state: 'failed',
      progress: 0.7,
      art: art.still(3),
      ring: true,
      action: action('retry', copy.retry),
    },
    {
      id: 'done',
      title: copy.posted,
      status: copy.done,
      state: 'done',
      progress: 1,
      art: art.still(4),
      ring: true,
      action: action('clear', copy.clear),
    },
  ];
}

export function activityRows(art: TaskStoryArt, language: TaskStoryLanguage = 'en') {
  const copy = COPY[language];
  const states = taskStateRows(art, language);
  const byId = (id: string) => states.find((row) => row.id === id) as TaskStoryRow;
  return {
    running: [
      byId('known'),
      { ...byId('unknown'), id: 'download', status: copy.downloading, progress: 0.42 },
      {
        id: 'logbook',
        title: copy.logbook,
        status: copy.importingStatus,
        state: 'running' as const,
        progress: 0.25,
        glyph: 'logbook' as const,
      },
    ],
    waiting: [byId('queued'), { ...byId('waiting'), status: copy.signal }],
    attention: [{ ...byId('failed'), status: copy.failed }, byId('system')],
    finished: [byId('done')],
  };
}
