// Hears when the climber does something with their posts: Post, Try again, or an answer about mobile data. Only then
// does the app ask the system to keep it running for them (`background-work.ts`), as Apple and Android want it: in
// answer to the climber. Posts that go on by themselves after a cold start (`ResumePosts`) don't count.

const listeners = new Set<() => void>();

export function climberAsked(): void {
  listeners.forEach((listener) => listener());
}

export function onClimberAsked(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
