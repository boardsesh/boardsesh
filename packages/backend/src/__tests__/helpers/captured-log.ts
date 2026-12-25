import { Writable } from 'node:stream';
import { transports, type Logger } from 'winston';
import type TransportStream from 'winston-transport';
import { createBackendLogger } from '../../utils/logger';

/** A stream that keeps what is written to it. */
export function capturingStream(): { lines: string[]; stream: Writable } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  return { lines, stream };
}

/** The backend's logger, with the finished lines it prints instead of a console. */
export function capturingLogger(
  nodeEnv: string,
  otherTransports: TransportStream[] = [],
): { lines: string[]; logger: Logger } {
  const { lines, stream } = capturingStream();
  const logger = createBackendLogger({
    nodeEnv,
    processId: 7,
    logLevel: 'info',
    loggerTransports: [new transports.Stream({ stream }), ...otherTransports],
  });
  return { lines, logger };
}
