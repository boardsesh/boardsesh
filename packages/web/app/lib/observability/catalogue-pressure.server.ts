import http from 'node:http';
import * as Sentry from '@sentry/nextjs';

type PressureMetrics = {
  heapUsedBytes: number;
  heapLimitBytes: number;
  pressureMs: number;
  pressureRejected: number;
  collectionRequests: number;
  collectionErrors: number;
};

type CatalogueGuard = {
  setPressureReporter: (reporter: (event: 'sustained' | 'recovered', metrics: PressureMetrics) => void) => void;
};

export function installCataloguePressureAlerts() {
  // Only the standalone server preloads the guard. Re-registration replaces
  // its single callback without restarting the current pressure interval.
  const guard = Reflect.get(http, Symbol.for('boardsesh.public-page-load-guard')) as CatalogueGuard | undefined;
  guard?.setPressureReporter((event, metrics) => {
    if (event === 'recovered') {
      Sentry.logger.info('Public catalogue rendering resumed after heap pressure', metrics);
      return;
    }
    Sentry.captureMessage('Heap pressure blocked public catalogue rendering for five minutes', {
      level: 'error',
      tags: { component: 'public-page-load-guard' },
      extra: metrics,
    });
  });
}
