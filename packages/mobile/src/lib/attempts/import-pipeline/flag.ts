import { createMMKV } from 'react-native-mmkv';
import { createLaunchFlag } from '../../long-tasks/long-tasks-flag';

/** The `video-import-wizard` flag. Read once per launch, so that no import changes sides half way. */
export const importWizardFlag = createLaunchFlag(() => createMMKV({ id: 'boardsesh-video-import-wizard-flag-v1' }));
export const isImportWizardOn = (): boolean => importWizardFlag.isOn();
