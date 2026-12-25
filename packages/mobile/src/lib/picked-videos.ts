// Whether the phone's own picker was opened for a video since the app started. From then on a copy in its
// cache folder can belong to a screen that is still there.

let hasPicked = false;

export const markVideosPicked = (): void => {
  hasPicked = true;
};
export const hasPickedVideos = (): boolean => hasPicked;
