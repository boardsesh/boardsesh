import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryPage } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { GymWifiSectionView, type GymWifiSectionViewProps } from './GymWifiSectionView';

// "Gym Wi-Fi" on a gym's page, above its boards.

const noop = () => {};
const LONG_NAME = 'SouthernHighlandsClimbing_Guests';
/** 63 characters, as long as a password can be. */
const LONG_PASSWORD = 'chalk-up-and-send-it-before-the-gym-closes-at-eleven-tonight-63';

const Section = (props: Partial<GymWifiSectionViewProps>) => (
  <StoryPage ground="grouped">
    <GymWifiSectionView
      ssid="Sharma_Guest"
      access="SHARED"
      isHere
      password={null}
      task={null}
      isDone={false}
      news={null}
      onJoin={noop}
      onShowPassword={noop}
      onCopyPassword={noop}
      {...props}
    />
  </StoryPage>
);
const section = (name: string, props: Partial<GymWifiSectionViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <Section {...props} />,
});

const stories: StoryModule = {
  title: 'Gym page / Wi-Fi',
  stories: {
    atGym: section('At the gym'),
    password: section('They asked for the password', { password: 'boulder2027' }),
    joining: section('Joining', { task: 'join' }),
    showing: section('The password is on its way', { task: 'show' }),
    joined: section('On it', { isDone: true, news: { text: 'You’re on the gym’s Wi-Fi.', tone: 'success' } }),
    saved: section('Android: saved, and nobody knows more', {
      isDone: true,
      news: { text: 'Wi-Fi saved. Your phone joins it by itself.', tone: 'success' },
    }),
    away: section('Away from the gym', { isHere: false }),
    notHere: section('The server can’t tell that they are there', {
      news: {
        text: 'We couldn’t tell that you’re at this gym. Connect to one of its boards and try again, or ask at the desk.',
        tone: 'error',
      },
    }),
    open: section('No password', { access: 'OPEN' }),
    askStaff: section('The password is at the desk', { access: 'ASK_STAFF' }),
    staff: section('Staff, with Change and Remove', { onEdit: noop, onRemove: noop }),
    longest: section('The longest name and password (set the simulator to AX1 as well)', {
      ssid: LONG_NAME,
      password: LONG_PASSWORD,
    }),
    narrow: {
      name: '320 points wide, with the longest name and password',
      layout: 'fullscreen',
      render: () => (
        <NarrowPhone width={320}>
          <Section ssid={LONG_NAME} password={LONG_PASSWORD} onEdit={noop} onRemove={noop} />
        </NarrowPhone>
      ),
    },
  },
};
export default stories;
