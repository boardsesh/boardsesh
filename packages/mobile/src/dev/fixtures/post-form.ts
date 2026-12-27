import { buildInstagramCaption } from '@boardsesh/climb-actions';
import type { PostFormProps } from '../../components/video-post/PostForm';
import type { VideoPostTarget } from '../../components/video-post/video-post-target';
import { CLIMB_LOGS } from './climb-logs';

const noop = () => {};

export const postTarget = (boardName: string, name: string): VideoPostTarget => ({
  climb: { boardName, uuid: 'story', name, angle: 40, isMirror: false },
  difficulty: '7a/V6',
  isHidden: false,
  sticker: null,
  caption: buildInstagramCaption({ climbName: name, angle: 40, boardType: boardName, grade: '7a/V6', setter: 'maya' }),
});

/** The log that the video fits, with others to pick. */
export const ON_A_LOG: PostFormProps['log'] = {
  audience: 'public',
  picker: null,
  row: { on: { kind: 'log', log: CLIMB_LOGS[0] }, onPress: noop },
  form: null,
  isWaiting: false,
  needsGrade: false,
  pin: noop,
};
