import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import { useTranslation } from 'react-i18next';
import type { WifiForm, WifiFormProblem } from '../../lib/guest-wifi/guest-wifi-network';
import type { WifiFormTrouble } from '../../lib/guest-wifi/wifi-form-state';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { cardCorners, spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { ChromeIconButton } from '../ChromeIconButton';
import { CompFootnote, CompFormScroll, CompGroup, CompGroupLabel, CompTextField } from '../comp-setup/CompFormParts';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { GymWifiCardView } from './GymWifiCardView';
import { GymWifiRowPreview } from './GymWifiRowView';

/** The notice's ground: the violet as a wash, as Home's quiet tile has it. */
const WASH = 0.2;
const noop = () => {};

export type GuestWifiFormViewProps = {
  form: WifiForm;
  onChange: (changes: Partial<WifiForm>) => void;
  problem: WifiFormProblem;
  /** `offline`: nothing was sent. */
  trouble: WifiFormTrouble | 'offline' | null;
  task: 'save' | 'show' | null;
  /** A password is saved, and they haven't seen or typed it here. */
  hasUnseenPassword: boolean;
  /** A password is saved, and saving this deletes it. */
  erasesPassword: boolean;
  onShowSaved: () => void;
};

// A network's name and password are typed as they are: no keyboard corrects them, and no password manager keeps them.
const AS_TYPED = {
  autoCapitalize: 'none',
  autoCorrect: false,
  spellCheck: false,
  autoComplete: 'off',
  textContentType: 'none',
} as const;

function useTroubleWords(): Record<NonNullable<GuestWifiFormViewProps['trouble']>, string> {
  const { t } = useTranslation('boards');
  return {
    name: t('mobile.gymWifi.form.problem.nameUnusable'),
    password: t('mobile.gymWifi.form.problem.password'),
    noStaff: t('mobile.gymWifi.form.trouble.noStaff'),
    probation: t('mobile.gymWifi.form.trouble.probation'),
    notStaff: t('mobile.gymWifi.form.trouble.notStaff'),
    off: t('mobile.gymWifi.form.trouble.off'),
    busy: t('mobile.gymWifi.form.trouble.busy'),
    unavailable: t('mobile.gymWifi.form.trouble.unavailable'),
    failed: t('mobile.gymWifi.form.trouble.failed'),
    changed: t('mobile.gymWifi.form.trouble.changed'),
    unreadable: t('mobile.gymWifi.trouble.unreadable'),
    unseen: t('mobile.gymWifi.trouble.failed'),
    offline: t('mobile.gymWifi.form.trouble.offline'),
  };
}

/** Where a gym's staff share its guest Wi-Fi. Cancel and Save are in the bar. */
export function GuestWifiFormView({
  form,
  onChange,
  problem,
  trouble,
  task,
  hasUnseenPassword,
  erasesPassword,
  onShowSaved,
}: GuestWifiFormViewProps) {
  const { t } = useTranslation('boards');
  const troubleWords = useTroubleWords();
  const isSaving = task === 'save';
  return (
    <CompFormScroll testID="guest-wifi-form">
      <InlineSheetError message={trouble && troubleWords[trouble]} visible={trouble !== null} scope="guest-wifi" />
      <GuestNetworkOnly />
      <NameField ssid={form.ssid} problem={problem.ssid} editable={!isSaving} onChange={onChange} />
      <CompGroup footnote={form.sharesPassword || form.isOpen ? undefined : t('mobile.gymWifi.form.askBody')}>
        <SwitchRow
          label={t('mobile.gymWifi.form.share')}
          description={erasesPassword ? t('mobile.gymWifi.form.shareOffErases') : t('mobile.gymWifi.form.shareBody')}
          wrapDescription
          value={form.sharesPassword}
          onValueChange={(sharesPassword) => onChange({ sharesPassword })}
          disabled={isSaving}
        />
        {form.sharesPassword ? null : (
          <SwitchRow
            label={t('mobile.gymWifi.form.open')}
            description={t('mobile.gymWifi.form.openBody')}
            wrapDescription
            value={form.isOpen}
            onValueChange={(isOpen) => onChange({ isOpen })}
            disabled={isSaving}
          />
        )}
      </CompGroup>
      {form.sharesPassword ? (
        <PasswordField
          password={form.password}
          problem={problem.password}
          editable={task === null}
          onChange={onChange}
          hasUnseenPassword={hasUnseenPassword}
          onShowSaved={onShowSaved}
        />
      ) : null}
      <CompGroupLabel>{t('mobile.gymWifi.form.preview')}</CompGroupLabel>
      <Preview form={form} />
    </CompFormScroll>
  );
}

function GuestNetworkOnly() {
  const { t } = useTranslation('boards');
  const { brandColors } = useTheme();
  const ink = brandColors.primaryStrong;
  return (
    <View style={[styles.notice, { backgroundColor: withAlpha(brandColors.primaryFill, WASH) }]} accessible>
      <Icon name="people" size={24} color={ink} />
      <View style={styles.noticeWords}>
        <Text variant="headline" color={ink}>
          {t('mobile.gymWifi.form.guestOnly.title')}
        </Text>
        <Text variant="subheadline" color={ink}>
          {t('mobile.gymWifi.form.guestOnly.body')}
        </Text>
      </View>
    </View>
  );
}

type FieldProps<Problem> = { problem: Problem; editable: boolean; onChange: (changes: Partial<WifiForm>) => void };

function NameField({ ssid, problem, editable, onChange }: FieldProps<WifiFormProblem['ssid']> & { ssid: string }) {
  const { t } = useTranslation('boards');
  const errors = {
    empty: null,
    tooLong: t('mobile.gymWifi.form.problem.nameLong'),
    unusable: t('mobile.gymWifi.form.problem.nameUnusable'),
  };
  return (
    <PostHogMaskView>
      <CompTextField
        {...AS_TYPED}
        label={t('mobile.gymWifi.form.name')}
        value={ssid}
        onChangeText={(text) => onChange({ ssid: text })}
        editable={editable}
        error={problem && errors[problem]}
        testID="guest-wifi-name"
      />
    </PostHogMaskView>
  );
}

type PasswordFieldProps = FieldProps<WifiFormProblem['password']> & {
  password: string;
  hasUnseenPassword: boolean;
  onShowSaved: () => void;
};

/** Shown while they type, as it has to match a router's: the eye hides it from whoever looks over their shoulder. */
function PasswordField({ password, problem, editable, onChange, hasUnseenPassword, onShowSaved }: PasswordFieldProps) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const [isHidden, setIsHidden] = useState(false);
  // Not while they are still on their way to the eighth character.
  const [hasLeft, setHasLeft] = useState(false);
  const isBeyondHelp = password.length > 63 || /[^\x20-\x7E]/.test(password);
  const isWrong = problem === 'unusable' && (hasLeft || isBeyondHelp);
  return (
    <View style={styles.password}>
      <PostHogMaskView>
        <CompTextField
          {...AS_TYPED}
          label={t('mobile.gymWifi.form.password')}
          value={password}
          onChangeText={(text) => onChange({ password: text })}
          onFocus={() => setHasLeft(false)}
          onBlur={() => setHasLeft(true)}
          secureTextEntry={isHidden}
          monospaced
          editable={editable}
          error={isWrong ? t('mobile.gymWifi.form.problem.password') : null}
          accessory={
            <ChromeIconButton
              icon={isHidden ? 'visibility.off' : 'visibility'}
              appearance="bare"
              role="action"
              accessibilityLabel={isHidden ? t('mobile.gymWifi.form.showTyped') : t('mobile.gymWifi.form.hideTyped')}
              onPress={() => setIsHidden(!isHidden)}
              style={styles.eye}
              testID="guest-wifi-eye"
            />
          }
          testID="guest-wifi-password"
        />
      </PostHogMaskView>
      {hasUnseenPassword ? (
        <View style={styles.saved}>
          <CompFootnote>{t('mobile.gymWifi.form.typeAgain')}</CompFootnote>
          <TextAction
            label={t('mobile.gymWifi.form.showSaved')}
            onPress={onShowSaved}
            wraps
            testID="guest-wifi-show-saved"
          />
        </View>
      ) : null}
      <View style={styles.who}>
        <Icon name="location" size={16} color={systemColors.secondaryLabel} />
        <Text variant="footnote" tone="secondary" style={styles.whoWords}>
          {t('mobile.gymWifi.form.whoSees')}
        </Text>
      </View>
    </View>
  );
}

/** Home's row. With the password at the desk there is none, and climbers find the network on the gym's page. */
function Preview({ form }: { form: WifiForm }) {
  const asksStaff = !form.sharesPassword && !form.isOpen;
  const preview: ReactNode = asksStaff ? (
    <View style={styles.pagePreview}>
      <GymWifiCardView
        ssid={form.ssid}
        access="ASK_STAFF"
        isHere
        password={null}
        task={null}
        isDone={false}
        news={null}
        onJoin={noop}
        onShowPassword={noop}
        onCopyPassword={noop}
      />
    </View>
  ) : (
    <Card>
      <View style={styles.rowPreview}>
        <GymWifiRowPreview ssid={form.ssid} />
      </View>
    </Card>
  );
  return <View testID="guest-wifi-preview">{preview}</View>;
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing[4], padding: spacing[4], ...cardCorners },
  noticeWords: { flex: 1, minWidth: 0, gap: 2 },
  password: { gap: spacing[2] },
  eye: { marginEnd: spacing[1] },
  saved: { gap: spacing[2], alignItems: 'flex-start' },
  who: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  whoWords: { flex: 1, minWidth: 0 },
  // The card has its own 16pt around what is in it, which the row's 44pt doesn't need above and below.
  rowPreview: { marginVertical: -spacing[2] },
  // The gym page's card brings its gutter along.
  pagePreview: { marginHorizontal: -spacing[4] },
});
