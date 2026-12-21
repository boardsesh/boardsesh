/// <reference types="node" />

import { createServer } from 'node:http';

export const PHASES = ['contention', 'prepare-reload', 'verify-reload'] as const;
export const MAX_RECEIPT_BYTES = 256 * 1024;
export type Phase = (typeof PHASES)[number];
export type QaReceipt = Record<string, unknown> & {
  runId: string;
  phase: Phase;
  status: 'passed' | 'failed' | 'holding' | 'reloaded';
  runtimeId: string;
  details?: Record<string, unknown>;
};

/**
 * Every simulator can reach the same loopback port, including apps that
 * outlived an earlier run. Only this Metro session may request work or
 * submit results. The session UUID is public.
 */
export function createQaControlServer(
  sessionId: string | undefined,
  platform: 'android' | 'ios',
  command: () => Record<string, unknown> | null,
  receive: (body: string) => void,
) {
  if (!sessionId || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(sessionId)) {
    throw new Error('Start Metro and the driver with the same fresh EXPO_PUBLIC_OFFLINE_WRITE_QA_SESSION_ID UUID');
  }
  return createServer(async (request, response) => {
    if (
      request.headers['x-boardsesh-qa-session'] !== sessionId ||
      request.headers['x-boardsesh-qa-platform'] !== platform
    ) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === 'GET' && request.url === '/command') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(command()));
      return;
    }
    if (request.method !== 'POST' || request.url !== '/receipt') {
      response.writeHead(404).end();
      return;
    }
    try {
      let body = '';
      request.setEncoding('utf8');
      for await (const chunk of request) {
        body += String(chunk);
        if (Buffer.byteLength(body) > MAX_RECEIPT_BYTES) {
          throw new Error('Receipt too large');
        }
      }
      receive(body);
      response.writeHead(200).end('ok');
    } catch {
      response.writeHead(400).end('Invalid receipt');
    }
  });
}

/** Reject interleaved runs even if two simulators loaded the same Metro bundle. */
export function assertQaRunContinuity(receipts: readonly QaReceipt[], runId: string, platform: 'android' | 'ios') {
  const [started, holding, reloaded, verified] = receipts;
  if (
    receipts.length !== 4 ||
    !started ||
    !holding ||
    !reloaded ||
    !verified ||
    receipts.some(
      (receipt) =>
        receipt.runId !== runId ||
        receipt.platform !== platform ||
        receipt.databaseName !== `offline-write-qa-${runId}-reload.db`,
    ) ||
    started.phase !== 'contention' ||
    started.status !== 'passed' ||
    holding.phase !== 'prepare-reload' ||
    holding.status !== 'holding' ||
    reloaded.phase !== 'prepare-reload' ||
    reloaded.status !== 'reloaded' ||
    verified.phase !== 'verify-reload' ||
    verified.status !== 'passed' ||
    started.runtimeId !== holding.runtimeId ||
    reloaded.runtimeId === holding.runtimeId ||
    reloaded.runtimeId !== verified.runtimeId ||
    reloaded.details?.previousRuntimeId !== holding.runtimeId ||
    verified.details?.previousRuntimeId !== holding.runtimeId
  ) {
    throw new Error('Expected one contention and holding runtime, then one matching replacement runtime');
  }
}
