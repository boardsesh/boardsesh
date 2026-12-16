export type InstallSource = 'google-play' | 'sideloaded-apk';

export type NativeInstallSource = {
  installingPackageName: string | null;
  initiatingPackageName: string | null;
  packageSource: 'store' | 'local-file' | 'downloaded-file' | 'unspecified' | 'other' | null;
};

const GOOGLE_PLAY_PACKAGE = 'com.android.vending';

/** Best-effort display metadata, never a trust or security check. */
export function classifyInstallSource(source: NativeInstallSource | null): InstallSource | null {
  if (!source) {
    return null;
  }

  const installingFromPlay = source.installingPackageName === GOOGLE_PLAY_PACKAGE;
  const initiatingFromPlay = source.initiatingPackageName === GOOGLE_PLAY_PACKAGE;
  const fileSource = source.packageSource === 'local-file' || source.packageSource === 'downloaded-file';

  // Do not choose between conflicting installer identities or a Play identity
  // paired with a file source. Missing initiating metadata is normal on older OSes.
  if (installingFromPlay) {
    if (source.initiatingPackageName && !initiatingFromPlay) {
      return null;
    }
    if (fileSource || source.packageSource === 'other') {
      return null;
    }
    return 'google-play';
  }
  if (initiatingFromPlay) {
    return null;
  }

  // File-source metadata is affirmative evidence. A missing installer or
  // unspecified source alone says nothing about whether the user sideloaded.
  return fileSource ? 'sideloaded-apk' : null;
}
