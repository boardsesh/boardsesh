// Which queue is running, for the few things that reach it from outside its screens. Nothing in here
// loads the upload library, so a sign-out can use it on any platform.

type PostsAtWork = {
  owner: string;
  setOwner: (owner: string | null) => void;
  /** Stops every video that is not live yet and tells the server. Never rejects, and never takes long. */
  takeBack: () => Promise<void>;
  leftToSend: () => number;
};

/**
 * Two queues would send the same video twice and write over each other's list, so one that starts
 * makes the other stop. A development reload can leave an old one behind.
 */
let atWork: PostsAtWork | null = null;

/** The ones that are still made ready for the queue. */
type Preparing = { stop: () => void; left: () => number };
let preparing: Preparing | null = null;
export function preparesWith(jobs: Preparing): void {
  preparing = jobs;
}

export function startWork(posts: PostsAtWork): void {
  if (atWork?.setOwner !== posts.setOwner) {
    atWork?.setOwner(null);
  }
  atWork = posts;
}

export function stopWork(setOwner: PostsAtWork['setOwner']): void {
  if (atWork?.setOwner === setOwner) {
    atWork = null;
  }
}

/** Whose videos the queue has. Null while it has nobody's. */
export const postsOwner = (): string | null => atWork?.owner ?? null;

/** Runs `change` with nothing on its way, and has the queue read its list again. Not for `keep`, whose videos stay. */
export function whilePostsRest(change: () => void, keep: string | null = null): void {
  const resting = atWork?.owner === keep ? null : atWork;
  resting?.setOwner(null);
  change();
  resting?.setOwner(resting.owner);
}

/** For a sign-out, while the account can still tell the server: after it, nobody can. */
export function takeBackVideoPosts(): Promise<void> {
  preparing?.stop();
  return atWork?.takeBack() ?? Promise.resolve();
}

/** How many videos a sign-out would stop. */
export const videosLeftToSend = (): number => (atWork?.leftToSend() ?? 0) + (preparing?.left() ?? 0);
