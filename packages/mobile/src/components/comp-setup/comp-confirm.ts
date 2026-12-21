import { Alert } from 'react-native';

/** The strings a confirm shows, already translated. */
export type CompConfirmCopy = {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  destructive?: boolean;
};

/** A system alert that resolves true for the confirm button. Dismissing it is "cancel". */
export function confirmCompAction(copy: CompConfirmCopy): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      copy.title,
      copy.body,
      [
        { text: copy.cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: copy.confirm, style: copy.destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export type LadderImportCopy = {
  title: string;
  body: string;
  add: string;
  replace: string;
  cancel: string;
};

/**
 * Before a playlist is copied onto a ladder that already has climbs: add them
 * after the last climb, or replace the ladder. Null is "cancel".
 */
export function chooseLadderImport(copy: LadderImportCopy): Promise<'add' | 'replace' | null> {
  return new Promise((resolve) => {
    Alert.alert(
      copy.title,
      copy.body,
      [
        { text: copy.cancel, style: 'cancel', onPress: () => resolve(null) },
        { text: copy.replace, style: 'destructive', onPress: () => resolve('replace') },
        { text: copy.add, onPress: () => resolve('add') },
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}

/** A one-button notice, such as how many climbs an import skipped. */
export function showCompNotice(title: string, body: string, ok: string): void {
  Alert.alert(title, body, [{ text: ok }]);
}

// One confirmation per comp and app session: once the host has said the
// climbers agreed to show their names, the next switch doesn't ask again.
const consentConfirmed = new Set<string>();

/**
 * Before a name goes on the gym's screens, the host confirms the climber
 * agreed. Asked once per comp while the app is open.
 */
export async function confirmNameConsent(compUuid: string, copy: CompConfirmCopy): Promise<boolean> {
  if (consentConfirmed.has(compUuid)) {
    return true;
  }
  const agreed = await confirmCompAction(copy);
  if (agreed) {
    consentConfirmed.add(compUuid);
  }
  return agreed;
}

/** Tests only: forget every confirmation. */
export function resetNameConsentConfirmations(): void {
  consentConfirmed.clear();
}
