import { MoonBoardImportView, type MoonBoardImportViewProps } from './MoonBoardImportView';
import type { StoryModule } from '../../dev/stories/types';

const noop = () => {};

const base: MoonBoardImportViewProps = {
  source: 'invite',
  step: 'connect',
  progress: null,
  lastTryStopped: false,
  linked: false,
  username: '',
  password: '',
  onChangeUsername: noop,
  onChangePassword: noop,
  busy: null,
  canConnect: false,
  failure: null,
  onConnect: noop,
  onRequest: noop,
  onUnlink: noop,
  onRetryLoad: noop,
  onOpenCopied: noop,
  onClose: noop,
};

function story(name: string, overrides: Partial<MoonBoardImportViewProps>) {
  return {
    name,
    layout: 'fullscreen' as const,
    render: () => <MoonBoardImportView {...base} {...overrides} />,
  };
}

// Fake login values only: these never reach a server.
const filledIn = { username: 'climber@example.com', password: 'not-a-real-password', canConnect: true };

const stories: StoryModule = {
  title: 'MoonBoard logbook import',
  stories: {
    invite: story('Invite: connect', {}),
    filledIn: story('Invite: login typed', filledIn),
    linking: story('Invite: connecting', { ...filledIn, busy: 'link', canConnect: false }),
    wrongLogin: story('Wrong login', { username: 'climber@example.com', failure: { kind: 'wrong-login' } }),
    rateLimited: story('Too many tries', {
      username: 'climber@example.com',
      failure: { kind: 'rate-limited', retryAfterSeconds: 180 },
    }),
    notOpen: story('Not switched on yet', { ...filledIn, failure: { kind: 'not-open' } }),
    closed: story('Closed before the login form', { step: 'closed', source: 'settings' }),
    relink: story('Saved login rejected: sign in again', { step: 'relink', source: 'settings', linked: true }),
    settings: story('From Connected apps', { source: 'settings' }),
    ready: story('Connected, ready to copy', { step: 'ready', source: 'settings' }),
    queued: story('Copy requested', { step: 'in-progress', progress: 'queued' }),
    copying: story('Copying', { step: 'in-progress', progress: 'copying', source: 'settings' }),
    done: story('Copied, password deleted', { step: 'done', source: 'settings' }),
    doneLinked: story('Copied, login still saved', { step: 'done', source: 'settings', linked: true }),
    loadFailed: story('Status not readable', { step: 'load-failed', failure: { kind: 'network' } }),
  },
};

export default stories;
