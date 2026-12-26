// expo-router loads react-native, which Node cannot parse. A suite that only reaches a module that can
// navigate gets this. Suites about navigation register their own vi.mock, which takes precedence.
export const router = { push() {}, replace() {}, navigate() {}, back() {}, dismissTo() {}, dismissAll() {} };
export const useRouter = () => router;
