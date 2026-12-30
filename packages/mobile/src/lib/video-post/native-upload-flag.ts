import { createMMKV } from 'react-native-mmkv';
import { createLaunchFlag } from '../long-tasks/long-tasks-flag';

/** `native-video-upload` as this launch goes by it: what the last launch heard (`long-tasks-flag.ts`). */
export const nativeUploadFlag = createLaunchFlag(() => createMMKV({ id: 'boardsesh-native-video-upload-flag-v1' }));
