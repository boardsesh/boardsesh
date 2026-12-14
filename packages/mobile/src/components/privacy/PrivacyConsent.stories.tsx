import { PrivacyConsentView, type PrivacyConsentViewProps } from './PrivacyConsentView';
import type { StoryModule } from '../../dev/stories/types';

const noop = () => {};

const base: PrivacyConsentViewProps = {
  choicesDisabled: false,
  onAllow: noop,
  onDeny: noop,
  onOpenPrivacyPolicy: noop,
};

function story(name: string, overrides: Partial<PrivacyConsentViewProps>) {
  return {
    name,
    layout: 'fullscreen' as const,
    render: () => <PrivacyConsentView {...base} {...overrides} />,
  };
}

const stories: StoryModule = {
  title: 'Analytics consent',
  stories: {
    ask: story('First launch: Allow or No thanks', {}),
    loading: story('Stored choice still loading', { choicesDisabled: true }),
  },
};

export default stories;
