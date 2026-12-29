import { createMMKV } from 'react-native-mmkv';
import { createLaunchFlag } from '../launch-flag';

/** `native-video-upload` as this launch goes by it: what the last launch heard (`launch-flag.ts`). */
export const nativeUploadFlag = createLaunchFlag(() => createMMKV({ id: 'boardsesh-native-video-upload-flag-v1' }));
