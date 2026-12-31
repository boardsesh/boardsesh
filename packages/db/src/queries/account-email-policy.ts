type Environment = Readonly<Record<string, string | undefined>>;

function verificationMode(environment: Environment = process.env) {
  const mode = environment.ACCOUNT_EMAIL_VERIFICATION || 'legacy';
  if (mode !== 'legacy' && mode !== 'drain' && mode !== 'optional' && mode !== 'required') {
    throw new Error('Invalid ACCOUNT_EMAIL_VERIFICATION');
  }
  return mode;
}

/** Global enforcement also enables changes to already verified addresses. */
export function accountEmailRequired(): boolean {
  return verificationMode() === 'required';
}

export function accountEmailOptional(): boolean {
  return verificationMode() === 'optional';
}

// During rollback keep recording proof and honoring already issued links.
export function accountEmailProofsEnabled(environment?: Environment): boolean {
  return verificationMode(environment) !== 'legacy';
}

/** Both services must use the same fixed UTC instant, including during a scheduled cutover. */
export function accountEmailSignupFrom(environment: Environment = process.env): number | undefined {
  const from = environment.ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM;
  if (verificationMode(environment) !== 'optional' || from === undefined) {
    return undefined;
  }
  const instant = Date.parse(from);
  if (!Number.isFinite(instant) || new Date(instant).toISOString() !== from.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z')) {
    throw new Error('Invalid ACCOUNT_EMAIL_SIGNUP_REQUIRED_FROM');
  }
  return instant;
}

/** Use the original server-assigned account creation time, never the time of a login or password reset. */
export function accountEmailRequiredFor(createdAt: Date, environment: Environment = process.env): boolean {
  const from = accountEmailSignupFrom(environment);
  if (from === undefined) {
    return verificationMode(environment) === 'required';
  }
  const created = createdAt.getTime();
  if (!Number.isFinite(created)) {
    throw new Error('Missing account creation time');
  }
  return created >= from;
}

/** Preflight for signup validation and endpoints. Recheck the actual owner before issuing mail. */
export function accountEmailSignupRequired(environment?: Environment): boolean {
  return accountEmailRequiredFor(new Date(), environment);
}
