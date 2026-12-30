import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

// Sends the parts of a file without JavaScript, also after the app was closed. iOS: upload tasks in a background
// URLSession of its own. Android: a user-initiated data transfer job from Android 14 on, an ordinary job before that.
// Each file has a ledger on the phone (`UploadLedger.swift`, `PartLedger.kt`) that says which parts landed. The links
// in it are keys: `read` leaves them out, and nothing on either side logs them. In a browser, and in a binary from
// before this, `isAvailable` says no and nothing else does anything.

export type UploadNetwork = 'any' | 'unmetered';
export type UploadTrouble = 'refused' | 'expired' | 'phone-full' | 'file-gone';

export type UploadRequest = {
  postId: string;
  /** The account it is for. Nobody else is ever told about it. */
  owner: string;
  /** The file, in the app's documents folder. It is only read. */
  file: string;
  bytes: number;
  partSize: number;
  /** The parts that still have to go. The server has the others. `isLost`: send it, whatever the ledger says. */
  parts: { number: number; url: string; isLost: boolean }[];
  network: UploadNetwork;
  /** When the links stop working, in milliseconds since 1970. */
  expiresAt: number;
  /** How long to wait after one, two, three goes that broke off. The last one repeats. */
  retryAfter: number[];
  /** Android's notification while the app is closed. iOS shows nothing. */
  title: string;
  subtitle: string;
  channel: string;
  tapUrl: string;
};

export type UploadState = {
  landed: number[];
  inTheAir: number;
  network: UploadNetwork;
  failedTries: number;
  trouble: UploadTrouble | null;
  goesOnAlone: boolean;
  /** Why nothing of it goes out now. Android never says so: the app knows it there. */
  waitsFor: 'wifi' | 'room' | null;
};

type PartUploadNative = {
  handOver(request: UploadRequest): Promise<void>;
  /** What there isn't is left out. */
  read(
    postId: string,
    owner: string,
  ): (Omit<UploadState, 'trouble' | 'waitsFor'> & Partial<Pick<UploadState, 'trouble' | 'waitsFor'>>) | null;
  posts(): string[];
  cancel(postId: string): void;
  /** Everything of every account but this one. */
  clear(keepOwner: string | null): void;
  addListener(event: 'onUpload', listener: (upload: { postId: string }) => void): { remove(): void };
};

function findNative(): PartUploadNative | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return null;
  }
  try {
    return requireOptionalNativeModule<PartUploadNative>('BoardseshPartUpload');
  } catch {
    // No native side at all, as under a test runner.
    return null;
  }
}

const native = findNative();

/** A broken bridge counts as nothing there. */
function ask<Answer>(question: (module: PartUploadNative) => Answer, otherwise: Answer): Answer {
  if (!native) {
    return otherwise;
  }
  try {
    return question(native);
  } catch {
    return otherwise;
  }
}

export const isAvailable = (): boolean => native !== null;

/**
 * Hands over the parts that are left. Again with the same file, it takes the new links and leaves alone what is on its
 * way. Resolves once the ledger is on the phone.
 */
export async function handOver(request: UploadRequest): Promise<void> {
  if (!native) {
    throw new Error('This build has no native uploader');
  }
  await native.handOver(request);
}

/** What the ledger says, or null when this account has none for it. */
export function read(postId: string, owner: string): UploadState | null {
  const found = ask((module) => module.read(postId, owner), null);
  return found && { ...found, trouble: found.trouble ?? null, waitsFor: found.waitsFor ?? null };
}

/** Every file with a ledger, whoever it is from. */
export const posts = (): string[] => ask((module) => module.posts(), []);

/** Stops what is on its way and deletes the ledger and the part files. The file itself stays. */
export const cancel = (postId: string): void => ask((module) => module.cancel(postId), undefined);

export const clear = (keepOwner: string | null): void => ask((module) => module.clear(keepOwner), undefined);

/** Something changed about a file. At most four times a second while only bytes go out. */
export function onUpload(listener: (postId: string) => void): () => void {
  const subscription = ask((module) => module.addListener('onUpload', ({ postId }) => listener(postId)), null);
  return () => subscription?.remove();
}
