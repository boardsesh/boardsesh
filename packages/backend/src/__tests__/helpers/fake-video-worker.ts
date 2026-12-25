import { randomUUID } from 'node:crypto';
import { vi } from 'vite-plus/test';
import { PART_BYTES } from '../../services/hosted-beta/worker';

type Job = {
  status: 'uploading' | 'processing' | 'ready' | 'failed' | 'deleted';
  asked?: string;
  parts: Set<number>;
  count: number;
  report?: Record<string, unknown>;
  hidden?: boolean;
};

export const media = { width: 1080, height: 1920, durationMs: 4000, hasAudio: true };

/**
 * The video Worker as the backend sees it: it keeps every id it heard of, also
 * the deleted ones. Its own behaviour is tested in scripts/__tests__/hosted-beta-worker*.
 */
export function fakeVideoWorker(origin: string) {
  const jobs = new Map<string, Job>();
  const calls: string[] = [];

  function answer(id: string, action: string, payload: { sizeBytes: number }): unknown {
    const job = jobs.get(id);
    switch (action) {
      case 'begin': {
        const asked = JSON.stringify(payload);
        if (!job) {
          jobs.set(id, {
            status: 'uploading',
            asked,
            parts: new Set(),
            count: Math.ceil(payload.sizeBytes / PART_BYTES),
          });
        }
        const { asked: first, parts, count } = jobs.get(id)!;
        const numbers = Array.from({ length: count }, (_, index) => index + 1);
        return first === asked
          ? {
              partUrls: numbers.map((part) => [origin, 'part', id, part].join('/')),
              uploadedParts: numbers.filter((part) => parts.has(part)),
            }
          : null;
      }
      case 'status':
        return { status: job?.status ?? 'missing', ...job?.report };
      case 'hide':
      case 'show':
        if (job) {
          job.hidden = action === 'hide';
        }
        return { status: job?.status ?? 'missing' };
      case 'delete':
        jobs.set(id, { status: 'deleted', parts: new Set(), count: 0 });
        return { status: 'deleted' };
      default:
        throw new Error('Unexpected action ' + action);
    }
  }

  const fetch = vi.fn(async (url: string, init: { body: string }) => {
    const [id, action] = new URL(url).pathname.split('/').slice(3);
    calls.push(action);
    const reply = answer(id, action, JSON.parse(init.body));
    return reply ? Response.json(reply) : new Response(null, { status: 404 });
  });

  return {
    fetch,
    jobs,
    calls,
    /** The phone sends a part. The last one starts the encoder. */
    land(id: string, part: number) {
      const job = jobs.get(id)!;
      job.parts.add(part);
      if (job.parts.size === job.count) {
        job.status = 'processing';
      }
    },
    ready(id: string) {
      const generation = randomUUID();
      Object.assign(jobs.get(id)!, { status: 'ready', report: { generation, media } });
      return generation;
    },
    fail(id: string, reason?: string) {
      Object.assign(jobs.get(id)!, { status: 'failed', report: { reason } });
    },
    /** A posted video that is done, as the Worker remembers it. */
    knows(id: string) {
      jobs.set(id, { status: 'ready', parts: new Set(), count: 1 });
    },
    /** Whether a link that is out still opens the video. The Worker asks this for every file. */
    opens(link: string) {
      const [role, id] = new URL(link).pathname.split('/').slice(1);
      const job = jobs.get(id);
      return job?.status === 'ready' && (role === 'review' || !job.hidden);
    },
    /** The Worker acts on the next call to `action`, but its answer never arrives. */
    loseNextReply(action: string) {
      const real = fetch.getMockImplementation()!;
      fetch.mockImplementation(async (url, init) => {
        const reply = await real(url, init);
        if (url.endsWith('/' + action)) {
          fetch.mockImplementation(real);
          throw new Error('Connection lost');
        }
        return reply;
      });
    },
  };
}
