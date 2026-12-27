import { AppState } from 'react-native';
import { openAppSettings } from './open-app-settings';

/** Opens Settings and answers once they are back, or at once when it didn't open. */
export function visitAppSettings(): Promise<void> {
  return new Promise((resolve) => {
    let hasLeft = false;
    const listening = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        hasLeft = true;
      } else if (state === 'active' && hasLeft) {
        finish();
      }
    });
    const finish = () => {
      listening.remove();
      resolve();
    };
    void openAppSettings().then((hasOpened) => {
      if (!hasOpened) {
        finish();
      }
    });
  });
}
