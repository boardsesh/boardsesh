/** The log was refused, so there is nothing for the video to go on. `words` are for the climber. */
export class LogNotSaved extends Error {
  constructor(readonly words: string) {
    super('The log for this video was not saved');
  }
}
