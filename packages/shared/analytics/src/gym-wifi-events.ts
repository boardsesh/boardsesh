// A gym's guest Wi-Fi (mobile, docs/product/gym-guest-wifi.md).
//
// Kept out of SHARED_EVENTS: www has none. Every property is a closed union.
// Never the network's name or password, and never which gym.

export const GYM_WIFI_EVENTS = {
  // The row was in front of them on Home, once per app opening. No props.
  RowShown: 'Gym Wi-Fi Row Shown',
  // ✕ on that row. No props.
  RowDismissed: 'Gym Wi-Fi Row Dismissed',
  // What a tap on Join came to. Props: { surface, outcome }.
  JoinFinished: 'Gym Wi-Fi Join Finished',
  // They copied the password. Props: { surface, from }: the copy button on the gym page, or the offer after a join that didn't work.
  PasswordCopied: 'Gym Wi-Fi Password Copied',
  // Staff saved the gym's network. Props: { access }.
  Saved: 'Gym Wi-Fi Saved',
  // Staff removed it. No props.
  Removed: 'Gym Wi-Fi Removed',
} as const;

export type GymWifiEventName = (typeof GYM_WIFI_EVENTS)[keyof typeof GYM_WIFI_EVENTS];

export type GymWifiSurface = 'home' | 'gym_page';

/**
 * `joined` was seen on the network (iPhone), `saved` only kept by the phone (Android). `no_password`: the server gave
 * none, so nothing was tried.
 */
export const GYM_WIFI_JOIN_OUTCOMES = ['joined', 'saved', 'declined', 'failed', 'unsupported', 'no_password'] as const;
export type GymWifiJoinOutcome = (typeof GYM_WIFI_JOIN_OUTCOMES)[number];

/** Who gets the password: nobody needs one, climbers at the gym, or whoever asks at the desk. */
export type GymWifiAccess = 'open' | 'shared' | 'ask_staff';

type JoinFinishedProps = { surface: GymWifiSurface; outcome: GymWifiJoinOutcome };
type PasswordCopiedProps = { surface: GymWifiSurface; from: 'button' | 'offer' };
type SavedProps = { access: GymWifiAccess };
type GymWifiEvent<Name extends GymWifiEventName, Properties> = { name: Name; properties: Properties };
type NoProps = Record<string, never>;

export const gymWifiRowShown = (): GymWifiEvent<typeof GYM_WIFI_EVENTS.RowShown, NoProps> => ({
  name: GYM_WIFI_EVENTS.RowShown,
  properties: {},
});

export const gymWifiRowDismissed = (): GymWifiEvent<typeof GYM_WIFI_EVENTS.RowDismissed, NoProps> => ({
  name: GYM_WIFI_EVENTS.RowDismissed,
  properties: {},
});

export const gymWifiJoinFinished = ({
  surface,
  outcome,
}: JoinFinishedProps): GymWifiEvent<typeof GYM_WIFI_EVENTS.JoinFinished, JoinFinishedProps> => ({
  name: GYM_WIFI_EVENTS.JoinFinished,
  properties: { surface, outcome },
});

export const gymWifiPasswordCopied = ({
  surface,
  from,
}: PasswordCopiedProps): GymWifiEvent<typeof GYM_WIFI_EVENTS.PasswordCopied, PasswordCopiedProps> => ({
  name: GYM_WIFI_EVENTS.PasswordCopied,
  properties: { surface, from },
});

export const gymWifiSaved = ({ access }: SavedProps): GymWifiEvent<typeof GYM_WIFI_EVENTS.Saved, SavedProps> => ({
  name: GYM_WIFI_EVENTS.Saved,
  properties: { access },
});

export const gymWifiRemoved = (): GymWifiEvent<typeof GYM_WIFI_EVENTS.Removed, NoProps> => ({
  name: GYM_WIFI_EVENTS.Removed,
  properties: {},
});
