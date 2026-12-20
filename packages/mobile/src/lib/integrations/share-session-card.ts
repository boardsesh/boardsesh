import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { validateShareImage, withTemporaryShareImage } from '../temporary-share-image';

export async function shareSessionCard(imageDataUrl: string, title: string, generation: number): Promise<void> {
  validateShareImage(imageDataUrl, generation);
  if (!(await isAvailableAsync())) {
    throw new Error('Image sharing unavailable');
  }
  await withTemporaryShareImage(imageDataUrl, generation, (uri) =>
    shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: title }),
  );
}
