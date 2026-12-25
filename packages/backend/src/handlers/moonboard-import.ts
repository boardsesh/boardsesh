import type { IncomingMessage, ServerResponse } from 'http';
import { z } from 'zod';
import type { MoonBoardImportProgressEvent } from '@boardsesh/shared-schema';
import { applyCorsHeaders } from './cors';
import { sendJson } from './http-utils';
import {
  admitLogbookImport,
  authenticateLogbookImport,
  logbookImportFailure,
  readLogbookImportBody,
  refuseLogbookFile,
} from './logbook-import-http';
import { describeRefusedMoonBoardValue } from './logbook-import-refused-value';
import { db } from '../db/client';
import { importMoonBoardExportData } from '../services/moonboard-import';

const MAX_IMPORT_BODY_BYTES = 25 * 1024 * 1024;

/** One request carries the whole file, so this is ten files a minute. */
export const MOONBOARD_IMPORT_REQUESTS_PER_MINUTE = 10;

const moonBoardExportLogRowSchema = z
  .object({
    lineNumber: z.number().int().positive(),
    problemId: z.number().int().positive().optional(),
    name: z.string().min(1).max(200).optional(),
    setter: z.string().min(1).max(200).optional(),
    setup: z.string().min(1).max(100).optional(),
    angle: z.number().int().min(0).max(90).optional(),
    isBenchmark: z.boolean().optional(),
    comment: z.string().max(2000).optional(),
    grade: z.string().min(1),
    tries: z.string().min(1),
    attempts: z.number().int().min(0),
    rating: z.number().int().min(1).max(5).nullable(),
    date: z.string().min(1),
  })
  .refine((row) => row.problemId != null || row.name != null, { message: 'it needs a ProblemId or a Name' });

const requestSchema = z.object({
  data: z.object({
    user: z
      .object({
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        setterName: z.string().optional(),
        username: z.string().optional(),
        city: z.string().optional(),
        country: z.string().optional(),
      })
      .default({}),
    logs: z.array(moonBoardExportLogRowSchema).default([]),
  }),
});

function writeImportEvent(res: ServerResponse, event: MoonBoardImportProgressEvent): void {
  res.write(`${JSON.stringify(event)}\n`);
}

export async function handleMoonBoardImport(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const userId = await authenticateLogbookImport(req, res);
  if (
    !userId ||
    !(await admitLogbookImport(req, res, userId, 'moonBoardImport', MOONBOARD_IMPORT_REQUESTS_PER_MINUTE))
  ) {
    return;
  }

  const body = await readLogbookImportBody(req, res, MAX_IMPORT_BODY_BYTES);
  if (!body) {
    return;
  }

  const validationResult = requestSchema.safeParse(body.json);
  if (!validationResult.success) {
    refuseLogbookFile(res, body.json, validationResult.error);
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Content-Type-Options': 'nosniff',
  });

  const { data } = validationResult.data;
  try {
    const results = await importMoonBoardExportData(db, userId, data, (event) => writeImportEvent(res, event));
    writeImportEvent(res, { type: 'complete', results });
  } catch (error) {
    writeImportEvent(res, logbookImportFailure('MoonBoardImport', error, describeRefusedMoonBoardValue(error, data)));
  } finally {
    res.end();
  }
}
