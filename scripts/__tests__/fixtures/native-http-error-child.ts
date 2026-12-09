/// <reference types="node" />

import { request } from 'node:http';
import { Socket } from 'node:net';
import { writeSync } from 'node:fs';
import { observeNativeHttpErrors } from '../../../packages/web/partner-oauth-e2e/native-http-error-observer';

const target = 'http://native.invalid/native-silent';
const mode = process.argv[2];
if (mode === 'observed' || mode === 'sink-throws') {
  observeNativeHttpErrors(target, (record) => {
    if (mode === 'sink-throws') {
      throw new Error('sink must not replace original failure');
    }
    writeSync(1, `${JSON.stringify(record)}\n`);
  });
}
// Public createConnection supplies an unconnected socket: no DNS or TCP call.
// Destroy before onSocketNT assigns it; Node creates/publishes the core error.
const pending = request(target, { createConnection: () => new Socket() });
pending.destroy();
// Deliberately no ordinary error listener: observation must retain fatal behavior.
