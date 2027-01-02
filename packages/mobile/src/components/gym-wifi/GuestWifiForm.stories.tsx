import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { wifiFormProblem, type WifiForm } from '../../lib/guest-wifi/guest-wifi-network';
import { GuestWifiFormView, type GuestWifiFormViewProps } from './GuestWifiFormView';

// Where a gym's staff share its guest Wi-Fi. Cancel and Save are in the route's own bar.

const noop = () => {};
const SHARED: WifiForm = { ssid: 'Sharma_Guest', sharesPassword: true, password: 'boulder2027', isOpen: false };

type Shown = Partial<Omit<GuestWifiFormViewProps, 'form'>> & { form?: Partial<WifiForm> };

function Form({ form: changes, ...props }: Shown) {
  const form = { ...SHARED, ...changes };
  return (
    <GuestWifiFormView
      form={form}
      problem={wifiFormProblem(form)}
      onChange={noop}
      trouble={null}
      task={null}
      hasUnseenPassword={false}
      erasesPassword={false}
      onShowSaved={noop}
      {...props}
    />
  );
}
/** A story has no bar. Android's is solid, so the page starts under it. On an iPhone the scroll view sees to that. */
function UnderTheBar({ children }: { children: ReactNode }) {
  const { top } = useSafeAreaInsets();
  return <View style={{ flex: 1, paddingTop: Platform.OS === 'android' ? top : 0 }}>{children}</View>;
}
const page = (name: string, shown: Shown = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <UnderTheBar>
      <Form {...shown} />
    </UnderTheBar>
  ),
});

const stories: StoryModule = {
  title: 'Gyms / Guest Wi-Fi form',
  stories: {
    empty: page('Nothing filled in yet', { form: { ssid: '', password: '' } }),
    filledIn: page('Name and password filled in (set the simulator to AX1 as well)'),
    savedPassword: page('A password is saved, and not shown', { form: { password: '' }, hasUnseenPassword: true }),
    showing: page('The saved password is on its way', {
      form: { password: '' },
      hasUnseenPassword: true,
      task: 'show',
    }),
    askStaff: page('The password stays at the desk', { form: { sharesPassword: false } }),
    erases: page('A password is saved, and sharing was switched off', {
      form: { sharesPassword: false },
      erasesPassword: true,
    }),
    changed: page('Somebody else saved it meanwhile', { form: { password: '' }, trouble: 'changed' }),
    open: page('A network without a password', { form: { sharesPassword: false, isOpen: true } }),
    nameTooLong: page('A name that is too long', { form: { ssid: 'Southern Highlands Climbing and Bouldering' } }),
    badPassword: page('A password no router takes', { form: { password: 'contraseña2027' } }),
    probation: page('Claimed less than 14 days ago', { trouble: 'probation' }),
    unreadable: page('The saved password can’t be read any more', {
      form: { password: '' },
      hasUnseenPassword: true,
      trouble: 'unreadable',
    }),
    offline: page('No signal', { trouble: 'offline' }),
    saving: page('Saving', { task: 'save' }),
    narrow: {
      name: '320 points wide',
      layout: 'fullscreen',
      render: () => (
        <NarrowPhone width={320}>
          <UnderTheBar>
            <Form form={{ ssid: 'SouthernHighlandsClimbing_Guests' }} />
          </UnderTheBar>
        </NarrowPhone>
      ),
    },
  },
};
export default stories;
