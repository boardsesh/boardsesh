import { GYM_PHOTO_MAX_DIMENSION, scaleToFit, type GymPhotoEncodingPlan } from './photo-image-utils';

/**
 * Downscale + re-encode via canvas per the plan. The canvas is filled white
 * before the draw because JPEG has no alpha channel, so a transparent PNG
 * would otherwise come out on a black ground.
 */
export async function encodePhotoThroughCanvas(file: File, plan: GymPhotoEncodingPlan): Promise<File> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);

      const { width, height } = scaleToFit(image.naturalWidth, image.naturalHeight, GYM_PHOTO_MAX_DIMENSION);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('Canvas not supported'));
        return;
      }

      if (plan.fillWhite) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(image, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Photo encoding failed'));
            return;
          }
          resolve(new File([blob], plan.outputFileName, { type: plan.outputMimeType }));
        },
        plan.outputMimeType,
        plan.quality,
      );
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to load image'));
    };

    image.src = objectUrl;
  });
}
