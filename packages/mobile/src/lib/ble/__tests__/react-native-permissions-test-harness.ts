import { vi } from 'vitest';

export const reactNativePermissionHarness = {
  platform: {
    OS: 'android' as 'android' | 'ios',
    Version: 31 as number | string,
  },
  permissionsAndroid: {
    PERMISSIONS: {
      ACCESS_FINE_LOCATION: 'ACCESS_FINE_LOCATION',
      ACCESS_COARSE_LOCATION: 'ACCESS_COARSE_LOCATION',
      BLUETOOTH_SCAN: 'BLUETOOTH_SCAN',
      BLUETOOTH_CONNECT: 'BLUETOOTH_CONNECT',
      POST_NOTIFICATIONS: 'POST_NOTIFICATIONS',
    },
    RESULTS: {
      GRANTED: 'granted',
      DENIED: 'denied',
      NEVER_ASK_AGAIN: 'never_ask_again',
    },
    requestMultiple: vi.fn(),
    request: vi.fn(),
    check: vi.fn(),
  },
  /** Behind `TurboModuleRegistry.get('PermissionsAndroid')`: true once a permission was denied and can be asked again. */
  shouldShowRequestPermissionRationale: vi.fn(),
};

export function resetReactNativePermissionHarness(): void {
  reactNativePermissionHarness.platform.OS = 'android';
  reactNativePermissionHarness.platform.Version = 31;
  reactNativePermissionHarness.permissionsAndroid.requestMultiple.mockResolvedValue({
    BLUETOOTH_SCAN: 'granted',
    BLUETOOTH_CONNECT: 'granted',
  });
  reactNativePermissionHarness.permissionsAndroid.request.mockResolvedValue('granted');
  reactNativePermissionHarness.permissionsAndroid.check.mockResolvedValue(false);
  reactNativePermissionHarness.shouldShowRequestPermissionRationale.mockResolvedValue(false);
}
