import { captureFingerprint, renderIdentity } from './inputs';
import { MAX_VIDEO_BYTES, type Project } from './project';
import { approvedOrigin, sha256 } from './storage';

// The unprivileged planner only needs a hint about public, already archived
// MP4s. Never copy the private review, posting instructions or input manifest.
export function archiveHintKey({ id, inputs }: { id: string; inputs: string }) {
  return 'cuts/' + id + '/' + inputs + '.txt';
}

async function available(project: Project, revision: string) {
  const hint = archiveHintKey(renderIdentity(project, revision));
  const signal = AbortSignal.timeout(12_000);
  try {
    const response = await fetch(approvedOrigin + '/' + hint, { signal, redirect: 'error' });
    if (!response.ok) {
      return false;
    }
    const digest = await response.text();
    if (!/^[a-f0-9]{64}$/.test(digest)) {
      return false;
    }
    const video = await fetch(approvedOrigin + '/' + project.id + '/' + digest + '.mp4', {
      method: 'HEAD',
      redirect: 'error',
      signal,
    });
    const size = Number(video.headers.get('content-length'));
    return (
      video.ok && size > 0 && size <= MAX_VIDEO_BYTES && video.headers.get('content-type')?.startsWith('video/mp4')
    );
  } catch {
    // A missing or unavailable index costs a recording, never an approval.
    return false;
  }
}

export async function capturePlan(projects: Project[], revision: string) {
  const ids: string[] = [];
  const platforms = new Set<'ios' | 'android'>();
  const takes: string[][] = [];
  for (const project of projects) {
    const scenes = project.scenes.filter((scene) => scene.type === 'app');
    if (!scenes.length || (await available(project, revision))) {
      continue;
    }
    ids.push(project.id);
    takes.push([project.id, captureFingerprint(project, revision)]);
    for (const scene of scenes) {
      platforms.add(scene.platform);
    }
  }
  return { ids, platforms: [...platforms], cache: sha256(JSON.stringify(takes)) };
}
