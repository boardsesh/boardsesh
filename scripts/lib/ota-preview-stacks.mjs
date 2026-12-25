import { isNativeAppAffecting } from './app-build-inputs.mjs';

// Like the publisher's reuse check, only trust a complete forward comparison.
export function comparisonChangesApp(diff) {
  if (diff?.status !== 'ahead' || !Array.isArray(diff.files) || diff.files.length >= 300) {
    return true;
  }
  return diff.files.some(
    (file) =>
      typeof file?.filename !== 'string' ||
      isNativeAppAffecting(file.filename) ||
      (typeof file.previous_filename === 'string' && isNativeAppAffecting(file.previous_filename)),
  );
}

export function previewPull({ number, head, base }) {
  if (
    !Number.isSafeInteger(number) ||
    typeof head?.ref !== 'string' ||
    typeof head.sha !== 'string' ||
    typeof base?.ref !== 'string'
  ) {
    throw new Error('Pull request is malformed.');
  }
  const repository = head.repo?.full_name;
  return {
    number,
    headRepository: typeof repository === 'string' ? repository : null,
    headRef: head.ref,
    headSha: head.sha,
    baseRef: base.ref,
  };
}

/**
 * Follow open base -> head links, including drafts. Only a branch in this
 * repository can be another PR's base. A fork with a matching branch name
 * must neither suppress a preview nor become eligible for a refresh.
 *
 * Each tip maps to the PRs whose paths can affect its preview, bottom first.
 * An empty list marks a lower layer, even during a retarget after a merge.
 * Unrelated tips are absent.
 */
export function mainPreviewStacks(pulls, repository) {
  const children = new Map();
  for (const pull of pulls) {
    if (pull.headRepository !== repository || pull.headRef === 'release/next' || pull.headRef === 'main') {
      continue;
    }
    if (!children.has(pull.baseRef)) {
      children.set(pull.baseRef, []);
    }
    children.get(pull.baseRef).push(pull);
  }

  const stacks = new Map();
  const pending = [{ ref: 'main', layers: [] }];
  while (pending.length) {
    const { ref, layers } = pending.pop();
    for (const pull of children.get(ref) ?? []) {
      if (stacks.has(pull.number)) {
        continue;
      }
      const stack = [...layers, pull.number];
      const hasChildren = children.has(pull.headRef);
      stacks.set(pull.number, hasChildren ? [] : stack);
      if (hasChildren) {
        pending.push({ ref: pull.headRef, layers: stack });
      }
    }
  }
  for (const pull of pulls) {
    if (pull.headRepository === repository && children.has(pull.headRef)) {
      stacks.set(pull.number, []);
    }
  }
  return stacks;
}

/** Recheck the live stack inside each publisher lane, including sandbox handoffs. */
export async function publisherLayers(github, repo, pr) {
  const repository = `${repo.owner}/${repo.repo}`;
  if (pr.head.repo?.full_name !== repository) {
    return [pr.number];
  }
  const open = await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', per_page: 100 });
  const pulls = open.map(previewPull);
  const current = open.find(({ number }) => number === pr.number);
  if (!current || current.head.sha !== pr.head.sha || current.base.ref !== pr.base.ref) {
    throw new Error('Preview PR moved while checking the stack.');
  }
  // Non-main targets (e.g. a frozen store branch) keep their own preview policy.
  return mainPreviewStacks(pulls, repository).get(pr.number) ?? [pr.number];
}
