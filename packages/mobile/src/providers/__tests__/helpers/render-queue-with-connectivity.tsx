import { render } from '@testing-library/react';
import { createElement, useEffect, type RefObject } from 'react';
import { ConnectivityBridge } from '../../../components/connectivity-bridge';
import { QueueProvider, useQueue } from '../../queue-provider';

type QueueHandle = ReturnType<typeof useQueue>;

function Probe({
  queueRef,
  wallHistory,
}: {
  queueRef: RefObject<QueueHandle | null>;
  wallHistory?: Array<string | null>;
}) {
  const queue = useQueue();
  useEffect(() => {
    queueRef.current = queue;
    wallHistory?.push(queue.state.currentClimbQueueItem?.uuid ?? null);
  }, [queue, queueRef, wallHistory]);
  return null;
}

export function renderAppWithRefresh(wallHistory?: Array<string | null>) {
  const queueRef: RefObject<QueueHandle | null> = { current: null };
  const app = () =>
    createElement(
      'div',
      null,
      createElement(ConnectivityBridge),
      createElement(QueueProvider, null, createElement(Probe, { queueRef, wallHistory })),
    );
  const screen = render(app());
  return { queueRef, refresh: () => screen.rerender(app()) };
}

export function renderApp() {
  return renderAppWithRefresh().queueRef;
}

export function currentQueue(queueRef: RefObject<QueueHandle | null>): QueueHandle {
  if (!queueRef.current) {
    throw new Error('queue context not mounted');
  }
  return queueRef.current;
}
