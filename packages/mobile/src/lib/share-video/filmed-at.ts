import { File, FileMode } from 'expo-file-system';
import { recordingTime } from './recording-time';

/** When a video was filmed, from its file. Null when it does not say. `arrivedMs` is when this phone's copy was made. */
export async function filmedAt(uri: string, arrivedMs: number): Promise<number | null> {
  try {
    const file = new File(uri);
    const handle = file.open(FileMode.ReadOnly);
    try {
      return await recordingTime(
        (offset, length) => {
          handle.offset = offset;
          return handle.readBytes(length);
        },
        file.size,
        arrivedMs,
      );
    } finally {
      handle.close();
    }
  } catch {
    // The video itself can still be fine.
    return null;
  }
}
