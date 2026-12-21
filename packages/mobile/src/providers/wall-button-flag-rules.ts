// The pure rules behind the wall button's two positive rollout flags. Dev builds
// read a flag as on unless it is set to off; release builds need an explicit on.

/** The rule behind `useWallFrostMotionEnabled`, for tests. */
export function wallFrostMotionOffered(flag: boolean | string | undefined): boolean {
  return __DEV__ ? flag !== false : flag === true;
}

/** The rule behind `useWallSwipeToDriveEnabled`, for tests. */
export function wallSwipeToDriveOffered(flag: boolean | string | undefined): boolean {
  return __DEV__ ? flag !== false : flag === true;
}
