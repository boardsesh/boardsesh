import { native } from './fake-native';

type Answer = { assets: unknown[] | null };

/** The phone's picker, as expo-image-picker opens it. */
export const picker = {
  /** Every picker that came up, still waiting for the climber. */
  opened: [] as { answer: (assets: unknown[]) => void; fail: (error: Error) => void }[],
  /** Android's one line: it opens its picker and copies what was picked, one after the other. */
  line: Promise.resolve() as Promise<unknown>,
  /** Android thinks that a picker is open, and turns the next one down once. */
  isOpen: false,
};

export function resetPicker() {
  Object.assign(picker, { opened: [], line: Promise.resolve(), isOpen: false });
}

/** Android copies a video from here on, whether somebody waits for it or not. */
export function startCopy(): () => void {
  let end = () => {};
  picker.line = new Promise<void>((resolve) => {
    end = resolve;
  });
  return end;
}

/** Stands in for the `expo-image-picker` module. */
export const imagePicker = {
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
  UIImagePickerPresentationStyle: { OVER_FULL_SCREEN: 'overFullScreen' },
  getPendingResultAsync: () => picker.line.then(() => null),
  launchImageLibraryAsync: async (): Promise<Answer> => {
    if (native.os === 'android') {
      await picker.line;
      if (picker.isOpen) {
        picker.isOpen = false;
        return { assets: null };
      }
      picker.isOpen = true;
    }
    try {
      return await new Promise<Answer>((resolve, reject) => {
        picker.opened.push({ answer: (assets) => resolve({ assets }), fail: reject });
      });
    } finally {
      picker.isOpen = false;
    }
  },
};
