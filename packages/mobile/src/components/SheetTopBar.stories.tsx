import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { StoryPage } from '../dev/stories/StoryPage';
import type { StoryModule } from '../dev/stories/types';
import { spacing } from '../theme/tokens';
import { AppMenu } from './AppMenu';
import { SheetTopBar } from './SheetTopBar';

const noop = () => {};

/** Every shape the bar takes, in words from real sheets. Open it at the largest text sizes: no button may leave the bar. */
function Bars() {
  const { t } = useTranslation('video');
  const { t: tClimbs } = useTranslation('climbs');
  const { t: tSession } = useTranslation('session');
  const more = (
    <AppMenu
      iconName="more"
      accessibilityLabel={t('compare.options')}
      actions={[{ label: t('compare.title') }]}
      onSelectIndex={noop}
    />
  );
  return (
    <StoryPage ground="plain">
      <View style={styles.bars}>
        <SheetTopBar title={tSession('mobile.session.inviteTitle')} leading={{ kind: 'close', onPress: noop }} />
        <SheetTopBar
          title={t('attempts.import')}
          leading={{ kind: 'close', onPress: noop }}
          trailing={{ kind: 'forward', label: t('linked.continue'), onPress: noop, prominent: true }}
        />
        <SheetTopBar
          title={t('attempts.selected', { number: 3 })}
          subtitle={t('yours.staysPrivate', { count: 2 })}
          wrapSubtitle
          titleAlign="start"
          leading={{ kind: 'close', onPress: noop }}
          trailingAccessory={more}
          trailing={{ kind: 'forward', label: t('yours.post', { number: 2 }), onPress: noop, prominent: true }}
        />
        {/* With the line that says a send failed. */}
        <SheetTopBar
          title={tClimbs('mobile.report.title')}
          leading={{ kind: 'cancel', onPress: noop }}
          trailing={{ kind: 'send', label: tClimbs('mobile.report.submit'), onPress: noop, prominent: true }}
          error={t('takenDown.askFailed')}
          reserveErrorSlot
        />
        {/* More than fits at any text size, so the title is cut and the actions are not. */}
        <SheetTopBar
          title={tSession('mobile.session.inviteTitle')}
          leading={{ kind: 'back', onPress: noop }}
          trailingAccessory={more}
          trailing={{
            kind: 'forward',
            label: tSession('mobile.session.addBlockConfirm'),
            onPress: noop,
            prominent: true,
          }}
        />
        <SheetTopBar
          title="Left Hand First"
          subtitle="Kilter · 40°"
          accentColor="#F2B705"
          leading={{ kind: 'cancel', onPress: noop }}
          trailing={{ label: tClimbs('mobile.tick.save'), onPress: noop, prominent: true }}
        />
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Sheet top bar',
  stories: { bars: { name: 'Every shape of the bar', layout: 'fullscreen', render: () => <Bars /> } },
};
export default stories;

const styles = StyleSheet.create({ bars: { gap: spacing[4] } });
