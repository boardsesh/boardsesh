import { MIME_TO_EXT } from '../lib/image-mime';
import { ALLOWED_IMAGE_SIZES, resizedVariantKey } from '../lib/image-resize';
import { deleteFromS3, listS3Objects } from './s3';

/** Every key an upload can have written for this account: each file type, with its smaller sizes. */
export function accountAvatarKeys(userId: string): string[] {
  return Object.values(MIME_TO_EXT).flatMap((extension) => {
    const baseKey = `avatars/${userId}.${extension}`;
    return [baseKey, ...ALLOWED_IMAGE_SIZES.map((size) => resizedVariantKey(baseKey, size))];
  });
}

/**
 * Delete every avatar file of an account and return the keys it held.
 *
 * Unlike `deleteUserAvatarsFromS3`, which tidies up behind a new picture and
 * swallows errors, this throws: nothing else would notice a file left behind.
 * It lists what is there, so a size or file type we stopped writing goes too.
 * The dot after the id keeps the prefix to this one account.
 */
export async function deleteAccountAvatars(userId: string): Promise<string[]> {
  const objects = await listS3Objects('media', `avatars/${userId}.`);
  await Promise.all(objects.map(({ key }) => deleteFromS3('media', key)));
  return objects.map(({ key }) => key);
}
