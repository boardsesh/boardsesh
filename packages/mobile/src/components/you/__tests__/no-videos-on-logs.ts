/** Stands in for `use-videos-on-logs`: a climber without videos. The same function all along, as the real one. */
const none = async () => new Map<string, number>();
export const useVideosOnLogs = () => none;
