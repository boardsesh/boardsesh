import type { VideoNoticeSettings } from '../../../lib/video-post/climb-video-notice-requests';
import type { PhonePush } from '../../../notifications/phone-push';
import type { MoreSection, MoreToggleRow } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

export type NoticeSwitch = keyof VideoNoticeSettings;

/** What the climber's account hears about, and whether this phone lets a push through. */
export type NoticesState = {
  saved: VideoNoticeSettings;
  /** What the switches were just put on, until that is saved or taken back. */
  picked: Partial<VideoNoticeSettings>;
  isOffline: boolean;
  phone: PhonePush;
  onChange: (which: NoticeSwitch, isOn: boolean) => void;
  onAllow: () => void;
  onOpenSettings: () => void;
};

/** Settings › Videos: which notices about their videos and their comments they want. */
export function buildNoticesSection(t: SettingsTranslate, state: NoticesState): MoreSection {
  const { saved, picked, isOffline, phone } = state;
  const isOn = (which: NoticeSwitch) => picked[which] ?? saved[which];
  const row = (which: NoticeSwitch, label: string, more: Partial<MoreToggleRow> = {}): MoreToggleRow => {
    const reason = isOffline ? t('video:settings.watchedOffline') : more.disabledReason;
    const isDisabled = isOffline || picked[which] !== undefined || more.disabled === true;
    return {
      kind: 'toggle',
      key: `videoNotices.${which}`,
      label,
      value: isOn(which),
      onValueChange: (next) => state.onChange(which, next),
      ...more,
      disabled: isDisabled,
      disabledReason: reason,
      // Android has no line of its own for the reason.
      subtitle: isDisabled && reason ? reason : more.subtitle,
    };
  };
  const areCommentsOn = isOn('comments');
  const isPhoneOff = areCommentsOn && (phone === 'ask' || phone === 'off');
  const push = areCommentsOn
    ? { subtitle: isPhoneOff ? t('video:settings.noticesPhoneOff') : undefined }
    : // Their choice stays on the account, and is back with the comments.
      { value: false, disabled: true, disabledReason: t('video:settings.noticesCommentsFirst') };
  return {
    key: 'videoNotices',
    title: t('video:settings.notices'),
    footer: t('video:settings.noticesWhy'),
    rows: [
      row('likes', t('video:settings.noticesLikes')),
      row('comments', t('video:settings.noticesComments')),
      row('commentPushes', t('video:settings.noticesPush'), push),
      ...(isPhoneOff
        ? [
            {
              kind: 'button',
              key: 'videoNotices.phone',
              label: phone === 'ask' ? t('video:settings.noticesAllow') : t('video:settings.noticesOpenSettings'),
              emphasis: 'subtle',
              onPress: phone === 'ask' ? state.onAllow : state.onOpenSettings,
            } as const,
          ]
        : []),
    ],
  };
}
