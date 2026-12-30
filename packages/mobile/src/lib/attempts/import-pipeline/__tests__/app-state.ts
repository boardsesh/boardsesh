// The `AppState` of React Native, for tests: they set `currentState` and tell the listeners. On its own, because the
// mock of `react-native` loads it.

const listeners = new Set<(state: string) => void>();
export const appState = {
  listeners,
  currentState: 'active',
  addEventListener: (_event: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
};
