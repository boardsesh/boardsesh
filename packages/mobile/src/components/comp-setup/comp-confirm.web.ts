import type { CompConfirmCopy, LadderImportCopy } from './comp-confirm';

export type { CompConfirmCopy, LadderImportCopy } from './comp-confirm';

/** The browser's own confirm, since React Native Web draws no `Alert` with buttons. */
export function confirmCompAction(copy: CompConfirmCopy): Promise<boolean> {
  if (typeof window === 'undefined') {
    return Promise.resolve(false);
  }
  return Promise.resolve(window.confirm(`${copy.title}\n\n${copy.body}`));
}

/** The browser confirm has two buttons, so the web adds after the last climb or cancels. */
export function chooseLadderImport(copy: LadderImportCopy): Promise<'add' | 'replace' | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  return Promise.resolve(window.confirm(`${copy.title}\n\n${copy.body}`) ? 'add' : null);
}

export function showCompNotice(title: string, body: string): void {
  if (typeof window !== 'undefined') {
    window.alert(`${title}\n\n${body}`);
  }
}

const consentConfirmed = new Set<string>();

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

export function resetNameConsentConfirmations(): void {
  consentConfirmed.clear();
}
