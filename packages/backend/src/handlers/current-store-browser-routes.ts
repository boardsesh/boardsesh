import { handleCurrentStoreWebSignOut } from './current-store-web-signout';
import { handleCurrentStoreWebSession } from './current-store-web-session';
import { handleCurrentStoreWebAuth } from './current-store-web-auth';
import { handleCurrentStorePasswordLogin } from './current-store-password-login';
import { handleCurrentStoreRegistration } from './current-store-registration';
import { handleCurrentStoreNativeTransfer } from './current-store-native-transfer';
import {
  NATIVE_TRANSFER_COMMAND_PATH,
  PRE_ENFORCEMENT_NATIVE_TRANSFER_PATH,
} from '@boardsesh/auth-protocol/native-oauth-transfer';
import { handleCurrentStoreWebOAuth } from './current-store-web-oauth';

/** Match browser commands before the separate native authentication endpoints. */
export function currentStoreBrowserHandler(pathname: string) {
  if (pathname.startsWith('/api/internal/auth/current-store/password/v1/')) {
    return handleCurrentStorePasswordLogin;
  }
  if (pathname.startsWith('/api/internal/auth/current-store/registration/v1/')) {
    return handleCurrentStoreRegistration;
  }
  if (pathname === '/api/internal/auth/current-store/signout') {
    return handleCurrentStoreWebSignOut;
  }
  if (pathname.startsWith('/api/internal/auth/current-store/web-session/v1/')) {
    return handleCurrentStoreWebSession;
  }
  if (
    pathname.startsWith('/api/internal/auth/current-store/web-oauth/v1/') ||
    pathname.startsWith('/api/internal/auth/current-store/pre-enforcement-web-oauth/v1/')
  ) {
    return handleCurrentStoreWebOAuth;
  }
  if (pathname === NATIVE_TRANSFER_COMMAND_PATH || pathname === PRE_ENFORCEMENT_NATIVE_TRANSFER_PATH) {
    return handleCurrentStoreNativeTransfer;
  }
  if (
    pathname === '/api/internal/auth/current-store/register' ||
    pathname === '/api/internal/auth/current-store/password' ||
    pathname === '/api/internal/auth/current-store/verify-email' ||
    pathname === '/api/internal/auth/current-store/resend-verification' ||
    pathname === '/api/internal/auth/current-store/forgot-password' ||
    pathname === '/api/internal/auth/current-store/reset-password' ||
    pathname === '/api/internal/auth/current-store/set-password'
  ) {
    return handleCurrentStoreWebAuth;
  }
  return undefined;
}
