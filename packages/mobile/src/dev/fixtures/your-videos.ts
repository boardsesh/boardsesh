import type { TFunction } from 'i18next';
import type { Outcome, SortedVideo, VideoClimb, VideoDay, VideoToSort } from '../../components/your-videos/your-video';

// A climber's own private videos. Names, times and counts are made up.

const climb = (name: string, difficulty: string, angle = 40): VideoClimb => ({
  name,
  boardName: 'kilter',
  difficulty,
  angle,
});
export const LEFT_HAND_FIRST = climb('Left Hand First', '7a/V6');
const FENDER_BENDER = climb('Fender Bender', '6b/V4');
const LONG_NAME = climb('Everything Is Better On The Other Side', '6c+/V5', 45);
const NO_FIFTEEN = climb('No. 15', '6a/V3');

/** Local time, so the words are the same wherever the picture is taken. */
const at = (month: number, day: number, hour: number, minute: number) => new Date(2026, month - 1, day, hour, minute);

export function yourVideos(t: TFunction<'video'>, locale: string) {
  const time = (when: Date) => when.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const day = (when: Date) => when.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
  const logged = (when: Date) => t('bulk.logged', { time: time(when) });

  const toSort: VideoToSort[] = [
    {
      id: 'sort-unknown',
      climb: null,
      isClimbGuessed: false,
      when: time(at(11, 19, 15, 51)),
      seconds: 20,
      guess: null,
      answer: null,
    },
    {
      id: 'sort-guess',
      climb: LONG_NAME,
      isClimbGuessed: false,
      when: logged(at(11, 18, 21, 15)),
      seconds: 13,
      guess: 'send',
      answer: null,
    },
    {
      id: 'sort-try',
      climb: LEFT_HAND_FIRST,
      isClimbGuessed: false,
      when: logged(at(11, 18, 19, 19)),
      seconds: 22,
      guess: 'try',
      answer: null,
    },
    {
      id: 'sort-lit',
      climb: FENDER_BENDER,
      isClimbGuessed: true,
      when: t('bulk.wall', { time: time(at(11, 18, 18, 42)) }),
      seconds: 31,
      guess: null,
      answer: null,
    },
  ];
  const sorted = (
    id: string,
    of: VideoClimb,
    outcome: Outcome,
    when: Date,
    seconds: number,
    state: SortedVideo['state'] = null,
  ): SortedVideo => ({ id, climb: of, outcome, when: time(when), seconds, state });

  const tuesday = at(11, 17, 21, 37);
  const saturday = at(10, 3, 17, 52);
  const days: VideoDay[] = [
    {
      key: 'tuesday',
      title: day(tuesday),
      videos: [
        sorted('send', LEFT_HAND_FIRST, 'send', tuesday, 20),
        sorted('try', LEFT_HAND_FIRST, 'try', at(11, 17, 21, 35), 16),
        sorted('unlogged', FENDER_BENDER, 'send', at(11, 17, 20, 58), 24, 'unlogged'),
        sorted('long', LONG_NAME, 'send', at(11, 17, 20, 31), 41),
      ],
    },
    {
      key: 'saturday',
      title: day(saturday),
      videos: [
        sorted('posted', NO_FIFTEEN, 'send', saturday, 31, 'posted'),
        sorted('older', LONG_NAME, 'try', at(10, 3, 17, 12), 18),
        sorted('oldest', NO_FIFTEEN, 'try', at(10, 3, 16, 48), 12),
      ],
    },
  ];
  const ofOneClimb: VideoDay[] = [
    {
      key: 'tuesday',
      title: day(tuesday),
      videos: [
        sorted('send', LEFT_HAND_FIRST, 'send', tuesday, 20),
        sorted('try', LEFT_HAND_FIRST, 'try', at(11, 17, 21, 35), 16),
        sorted('try-2', LEFT_HAND_FIRST, 'try', at(11, 17, 21, 28), 9),
      ],
    },
    {
      key: 'saturday',
      title: day(saturday),
      videos: [
        sorted('posted', LEFT_HAND_FIRST, 'send', saturday, 31, 'posted'),
        sorted('older', LEFT_HAND_FIRST, 'try', at(10, 3, 17, 40), 18),
      ],
    },
  ];
  return {
    toSort,
    days,
    ofOneClimb,
    lines: {
      sorting: logged(at(11, 18, 21, 15)),
      noClimb: time(at(11, 19, 15, 51)),
      own: `${t('bulk.ascent')} · ${t('log.when', { day: day(tuesday), time: time(tuesday) })}`,
    },
  };
}
