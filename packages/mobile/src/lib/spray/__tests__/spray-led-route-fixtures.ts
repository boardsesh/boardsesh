import { sprayLedPhotoKey } from '../spray-led-photo-key';

const homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const payload = {
  frame: { width: 1000, height: 800 },
  wall: { layoutId: 42, currentVersion: { id: 3 } },
  boardWidth: 1000,
  boardHeight: 800,
  homography,
  holds: [{ id: 7, cx: 500, cy: 400, r: 60 }],
  photo: { url: 'https://private/photo', width: 1200, height: 900, expiresAt: 'later' },
};
export const layout = {
  photoKey: sprayLedPhotoKey({ frame: { width: 1000, height: 800 }, homography }),
  wiring: { initialSkip: 2 },
};
