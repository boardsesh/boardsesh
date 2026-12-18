import type { ServerResponse } from 'http';
import { nativeAppIdentity, type NativeAppVariant } from '@boardsesh/shared-schema/native-app-identity';

function deepLinkBase(appVariant: NativeAppVariant = 'production'): string {
  return `${nativeAppIdentity(appVariant).scheme}://board-credentials/kilter`;
}

function completionUrl(
  returnUrl: string | undefined,
  status: 'connected' | 'error',
  reason?: string,
  completion?: string,
  appVariant?: NativeAppVariant,
): string {
  if (!returnUrl) {
    const nativeUrl = new URL(deepLinkBase(appVariant));
    nativeUrl.searchParams.set('status', status);
    if (reason) {
      nativeUrl.searchParams.set('reason', reason);
    }
    if (completion) {
      nativeUrl.searchParams.set('completion', completion);
    }
    return nativeUrl.toString();
  }

  const webUrl = new URL(returnUrl);
  webUrl.searchParams.set('kilter', status);
  if (reason) {
    webUrl.searchParams.set('reason', reason);
  } else {
    webUrl.searchParams.delete('reason');
  }
  if (completion) {
    webUrl.searchParams.set('completion', completion);
  } else {
    webUrl.searchParams.delete('completion');
  }
  return webUrl.toString();
}

export function redirectTo(res: ServerResponse, location: string, cookies: string[] = []): void {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
    ...(cookies.length > 0 ? { 'Set-Cookie': cookies } : {}),
  });
  res.end();
}

export function redirectSuccess(
  res: ServerResponse,
  returnUrl: string | undefined,
  completion: string,
  cookies: string[] = [],
  appVariant?: NativeAppVariant,
): void {
  redirectTo(res, completionUrl(returnUrl, 'connected', undefined, completion, appVariant), cookies);
}

export function redirectError(
  res: ServerResponse,
  returnUrl: string | undefined,
  reason: string,
  cookies: string[] = [],
  appVariant?: NativeAppVariant,
): void {
  redirectTo(res, completionUrl(returnUrl, 'error', reason, undefined, appVariant), cookies);
}
