import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/app/lib/auth/rate-limiter';
import { consistentDelay } from '@/app/lib/auth/password-reset';
import { AuthBackendUnavailableError, webPasswordMode } from '@/app/lib/auth/password-command-client.server';
import {
  forgotPasswordWithCommand,
  passwordRecoveryUnavailableResponse,
} from '@/app/lib/auth/password-recovery-command.server';
import { withEmailVerificationPrivacy } from '@/app/lib/auth/email-verification-response.server';
import { stagedPasswordClientKey } from '@/app/lib/auth/trusted-client-ip.server';

const MIN_RESPONSE_TIME_MS = 1500;

export async function POST(request: NextRequest) {
  return withEmailVerificationPrivacy(await handleForgotPassword(request));
}

async function handleForgotPassword(request: NextRequest) {
  const startTime = Date.now();
  let staged = false;

  try {
    // The staged budget is shared by every caller, so its key must not be forgeable.
    const clientIp = stagedPasswordClientKey(request) ?? getClientIp(request);
    // NOTE: checkRateLimit is in-memory and not shared across serverless instances.
    // This provides best-effort protection only. Add Redis/Upstash rate limiting
    // before relying on this as a production security control.
    const rateLimitResult = checkRateLimit(`forgot-password:${clientIp}`, 5, 60_000);

    if (rateLimitResult.limited) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateLimitResult.retryAfterSeconds),
          },
        },
      );
    }

    const mode = webPasswordMode();
    staged = mode === 'backend-staging';
    const body: unknown = await request.json();
    return await forgotPasswordWithCommand(request, body, mode);
  } catch (error) {
    if (staged || error instanceof AuthBackendUnavailableError) {
      return passwordRecoveryUnavailableResponse();
    }
    console.error('Forgot password request failed');
    return NextResponse.json({ error: 'Failed to process password reset request' }, { status: 500 });
  } finally {
    await consistentDelay(startTime, MIN_RESPONSE_TIME_MS);
  }
}
