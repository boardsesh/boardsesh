import { BOARD_TYPE_LABELS } from '@boardsesh/board-constants';
import { isDraftDeveloperTermsVersion, PARTNER_SUPPORT_EMAIL } from '@boardsesh/auth-protocol/partner-oauth';
import {
  compileNameRules,
  partnerNameImitation,
  partnerNameLetterProblem,
  type CompiledNameRules,
  type CompiledProtectedName,
  type ProtectedNameMatch,
} from './name-lookalikes';

/**
 * The rules a developer's app must meet before Boardsesh registers it. Pure:
 * no Better Auth, no database, nothing built at import, so the GraphQL entry
 * point can load it with partner OAuth off. `registration.ts` applies them;
 * docs/integrations/integration-platform.md "Self-service registration" is the contract.
 */

export const PARTNER_APPS_PER_DEVELOPER = 10;
export const PARTNER_REDIRECT_URIS_PER_APP = 10;

/**
 * New apps one account may register in any rolling window, deleted apps
 * included (`partner_app_registrations` keeps a row for every app ever
 * registered). Twice the 10-app cap: room to set up, throw away and redo a full
 * set of apps in one month, while delete-and-recreate cannot turn one account
 * into an endless supply of fresh client ids.
 */
export const PARTNER_APP_REGISTRATIONS_PER_WINDOW = 20;
export const PARTNER_APP_REGISTRATION_WINDOW_DAYS = 30;

/** Decision 22's launch caps, written to every new app's `oauth_app_policy` row. */
export const PARTNER_LAUNCH_MAX_ACTIVE_CONNECTIONS = 25;
export const PARTNER_LAUNCH_MAX_NEW_CONNECTIONS_PER_DAY = 20;

const NAME_MIN_LENGTH = 3;
const NAME_MAX_LENGTH = 50;
const URL_MAX_LENGTH = 2048;
/**
 * A redirect URI is read for every app whenever the partner CORS cache refreshes
 * (`registered-origins.ts`), so it is held shorter than a link. The longest one
 * registered by 2026-12-03 was 83 characters. New and changed URIs only: one an
 * app already has stays, so no app loses a working redirect.
 */
export const PARTNER_REDIRECT_URI_MAX_LENGTH = 512;

/** Server-derived registration policy, never read from submitted app fields. */
export interface PartnerRegistrationPolicy {
  allowBoardseshBranding?: boolean;
}

export const PARTNER_APP_APPLICATION_TYPES = ['web', 'native'] as const;
export type PartnerAppApplicationType = (typeof PARTNER_APP_APPLICATION_TYPES)[number];

/**
 * `docs/integrations/partner-api.md` section 2: confidential apps send their secret by Basic
 * or in the form, public apps send none. `private_key_jwt` is never offered: its
 * `jwks_uri` would be fetched inside the token transaction.
 */
export const PARTNER_APP_AUTH_METHODS = ['none', 'client_secret_basic', 'client_secret_post'] as const;
export type PartnerAppAuthMethod = (typeof PARTNER_APP_AUTH_METHODS)[number];

export interface PartnerAppInput {
  name: string;
  /** Who makes the app: "Made by" on the consent screen. Never the developer's account name. */
  publisherName: string;
  homepageUrl: string | null;
  privacyPolicyUrl: string;
  applicationType: PartnerAppApplicationType;
  tokenEndpointAuthMethod: PartnerAppAuthMethod;
  redirectUris: string[];
  /** The developer terms version the developer accepted: always the current one once validated. */
  acceptedTermsVersion: string;
}

/** An edit. A field left undefined keeps its value; `homepageUrl: null` clears it. */
export interface PartnerAppPatch {
  name?: string;
  publisherName?: string;
  homepageUrl?: string | null;
  privacyPolicyUrl?: string;
  redirectUris?: string[];
}

/** What a developer sees of one app. Never a secret. */
export interface PartnerAppRecord {
  clientId: string;
  name: string;
  /** Null only for an app registered before publishers were recorded. */
  publisherName: string | null;
  homepageUrl: string | null;
  privacyPolicyUrl: string;
  applicationType: PartnerAppApplicationType;
  tokenEndpointAuthMethod: PartnerAppAuthMethod;
  redirectUris: string[];
  createdAt: Date;
  suspendedAt: Date | null;
  suspensionReason: string | null;
  maxActiveConnections: number;
  maxNewConnectionsPerDay: number;
  /** Climbers connected now: the app redeemed a code and nobody has ended it. Deleting the app ends these. */
  activeConnections: number;
  /** The developer terms version accepted for this app. Null for an app registered before terms were recorded. */
  acceptedTermsVersion: string | null;
  /** True when `acceptedTermsVersion` is the deployment's current developer terms or a later version. */
  acceptedTermsCurrent: boolean;
  /**
   * True when the console can record the current terms for this app: they are
   * published, and the app has a policy row, fits the managed policy and is not
   * suspended. The same checks `acceptTerms` makes.
   */
  canAcceptTerms: boolean;
}

/** A new or rotated secret, returned once and never readable again. Null for a public app. */
export interface PartnerAppCredentials {
  app: PartnerAppRecord;
  clientSecret: string | null;
}

export type PartnerRegistrationRefusal =
  | 'invalid_input'
  | 'email_not_verified'
  | 'app_limit_reached'
  /** Too many new apps in the rolling window, deleted apps included. */
  | 'registration_limit_reached'
  /** Boardsesh banned the developer's account (`partner_developer_bans`). */
  | 'developer_banned'
  | 'not_found'
  | 'suspended'
  | 'no_secret'
  | 'terms_unpublished'
  /**
   * The developer's sign-in is older than the five minutes a change to where
   * the app's codes and tokens go needs, or its age is unknown (#7598).
   */
  | 'recent_sign_in_required'
  /** The app or publisher name is too close to a protected name; `field` says which. */
  | 'name_reserved'
  /**
   * Developer proof emails are paused for now: the hourly ceiling, or this
   * network's or this domain's hourly limit, was reached. Try again in an hour.
   */
  | 'email_proof_paused'
  /** This spelling's inbox had its proof emails for the day; support can confirm the address. */
  | 'email_inbox_limit'
  /** Proof emails cannot be sent at all (the keyring is missing): a configuration fault, not a limit. */
  | 'email_proof_unavailable'
  /** The stored app breaks the managed policy, so the console cannot change it; support can. */
  | 'app_not_managed'
  | 'busy';

/** Which consent-screen name a `name_reserved` refusal is about. */
export type PartnerNameField = 'name' | 'publisherName';

/** A refusal the developer can act on. The message is safe to show them. */
export class PartnerRegistrationError extends Error {
  /** For `name_reserved`: which name. */
  readonly field?: PartnerNameField;

  constructor(
    readonly reason: PartnerRegistrationRefusal,
    message: string,
    options?: ErrorOptions & { field?: PartnerNameField },
  ) {
    super(message, options);
    this.name = 'PartnerRegistrationError';
    if (options?.field) {
      this.field = options.field;
    }
  }
}

function invalid(message: string): never {
  throw new PartnerRegistrationError('invalid_input', message);
}

const CONTROL_OR_FORMAT_CHARACTER = /[\p{Cc}\p{Cf}]/u;

/** A boardsesh.com host, with or without subdomains and a trailing dot. */
function isBoardseshHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return host === 'boardsesh.com' || host.endsWith('.boardsesh.com');
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.') || host === '[::1]';
}

/** The only hosts an `http:` redirect may name: RFC 8252 section 7.3 loopback literals. */
const LOOPBACK_HTTP_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '[::1]']);

/** RFC 8252 section 7.1: a reverse-domain scheme, so it has at least one dot. Lower case, as URL writes it. */
const PRIVATE_USE_SCHEME = /^[a-z][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+$/;

/** A DNS label's limit, which a reverse-domain scheme's labels keep to as well. */
const SCHEME_LABEL_MAX_LENGTH = 63;

/** A scheme label that would make a custom scheme read as a web address: `https.app:/cb`. */
const WEB_SCHEME_LABELS: ReadonlySet<string> = new Set(['http', 'https']);

/**
 * Why a redirect URI cannot be registered for this kind of app, or null when it can.
 *
 * Default developer policy; global admins may use Boardsesh hosts/schemes.
 * URI safety and shape requirements apply to every developer.
 * Allowed, and matched as exact strings (only a loopback port may differ):
 * - `https://` on any host but `boardsesh.com` and its subdomains, and never a
 *   loopback host. Web and native apps.
 * - `http://127.0.0.1` or `http://[::1]`, any port or none. Native apps only.
 * - A private-use scheme with a dot and no host, such as
 *   `com.example.app:/oauth/boardsesh`, whose scheme does not contain
 *   `boardsesh`, does not start with `http` or `https`, and has no label longer
 *   than 63 characters or that imitates a protected name (`com.kilterboard.app`,
 *   `com.tensionboard.app`). Native apps only. The
 *   consent screen names the app by its scheme, so the scheme follows the name
 *   rules. RFC 8252 section 7.1 puts a single slash after the scheme, since
 *   nobody is the naming authority for it; a host such as
 *   `com.example.app://www.boardsesh.com/cb` would only give the URI a name it
 *   has no claim to.
 *
 * Every URI must be written exactly as a URL parser writes it back, so what is
 * stored is what an exact comparison will see. No fragment (not even an empty
 * `#`), no wildcard `*`, no user name or password, no whitespace or control
 * characters, at most 512 characters.
 */
export function partnerRedirectUriProblem(
  uri: string,
  applicationType: PartnerAppApplicationType,
  policy: PartnerRegistrationPolicy = {},
): string | null {
  if (uri.length === 0 || uri.length > PARTNER_REDIRECT_URI_MAX_LENGTH) {
    return `A redirect URI must be 1 to ${PARTNER_REDIRECT_URI_MAX_LENGTH} characters.`;
  }
  if (/\s/.test(uri) || CONTROL_OR_FORMAT_CHARACTER.test(uri)) {
    return 'A redirect URI cannot contain spaces or control characters.';
  }
  if (uri.includes('#')) {
    return 'A redirect URI cannot have a fragment (#).';
  }
  if (uri.includes('*')) {
    return 'A redirect URI cannot contain a wildcard (*).';
  }
  if (!URL.canParse(uri)) {
    return `${uri} is not an absolute URI.`;
  }
  const parsed = new URL(uri);
  if (parsed.href !== uri) {
    return `Write this redirect URI as ${parsed.href}`;
  }
  if (parsed.username || parsed.password) {
    return 'A redirect URI cannot carry a user name or password.';
  }

  if (parsed.protocol === 'https:') {
    if (!policy.allowBoardseshBranding && isBoardseshHost(parsed.hostname)) {
      return 'A redirect URI cannot point at boardsesh.com.';
    }
    if (isLoopbackHost(parsed.hostname)) {
      return 'A loopback redirect URI must use http://127.0.0.1 or http://[::1].';
    }
    return null;
  }

  if (parsed.protocol === 'http:') {
    if (applicationType !== 'native') {
      return 'A web app can only use https:// redirect URIs.';
    }
    if (!LOOPBACK_HTTP_HOSTS.has(parsed.hostname)) {
      return 'http:// is only allowed on the loopback addresses 127.0.0.1 and [::1].';
    }
    return null;
  }

  if (applicationType !== 'native') {
    return 'A web app can only use https:// redirect URIs.';
  }
  const scheme = parsed.protocol.slice(0, -1);
  if (!PRIVATE_USE_SCHEME.test(scheme)) {
    return 'A custom scheme must be a reverse domain name with a dot, such as com.example.app.';
  }
  if (!policy.allowBoardseshBranding && scheme.includes('boardsesh')) {
    return 'A redirect URI cannot use a Boardsesh scheme.';
  }
  const labels = scheme.split('.');
  if (labels.some((label) => label.length > SCHEME_LABEL_MAX_LENGTH)) {
    return `Each part of a custom scheme between dots can be at most ${SCHEME_LABEL_MAX_LENGTH} characters.`;
  }
  if (WEB_SCHEME_LABELS.has(labels[0])) {
    return 'A custom scheme cannot start with http or https.';
  }
  if (labels.some((label) => imitatedProtectedName(label, policy) !== null)) {
    return `A custom scheme cannot use a name Boardsesh protects. If you have the right to use it, write to ${PARTNER_SUPPORT_EMAIL}.`;
  }
  const afterScheme = uri.slice(parsed.protocol.length);
  if (afterScheme.startsWith('//')) {
    return 'A custom-scheme redirect URI has no host: write one slash after the scheme, such as com.example.app:/oauth/boardsesh.';
  }
  if (!afterScheme.startsWith('/')) {
    return 'A custom-scheme redirect URI needs a path, such as com.example.app:/oauth/boardsesh.';
  }
  return null;
}

/**
 * `kept` are the URIs the app has now. They are taken as they are, so an edit
 * never refuses a URI an older rule accepted; every other URI meets today's rules.
 */
export function validatePartnerRedirectUris(
  redirectUris: unknown,
  applicationType: PartnerAppApplicationType,
  policy: PartnerRegistrationPolicy = {},
  kept: readonly string[] = [],
): string[] {
  if (!Array.isArray(redirectUris) || !redirectUris.every((uri): uri is string => typeof uri === 'string')) {
    invalid('Redirect URIs must be a list of strings.');
  }
  if (redirectUris.length === 0) {
    invalid('Add at least one redirect URI.');
  }
  if (redirectUris.length > PARTNER_REDIRECT_URIS_PER_APP) {
    invalid(`An app can have at most ${PARTNER_REDIRECT_URIS_PER_APP} redirect URIs.`);
  }
  if (new Set(redirectUris).size !== redirectUris.length) {
    invalid('A redirect URI is listed twice.');
  }
  for (const uri of redirectUris) {
    const problem = kept.includes(uri) ? null : partnerRedirectUriProblem(uri, applicationType, policy);
    if (problem) {
      invalid(problem);
    }
  }
  return [...redirectUris];
}

/**
 * Names an app or its publisher may not use or imitate: Boardsesh, Aurora, the
 * MoonBoard's maker, and every board brand in BOARD_TYPE_LABELS. The other
 * makers trade under their board's brand, so the brand covers them. "Spray wall"
 * is a kind of wall, not a brand.
 */
export const PARTNER_APP_NAME_DENYLIST: readonly string[] = [
  'Boardsesh',
  'Aurora',
  'Moon Climbing',
  ...Object.entries(BOARD_TYPE_LABELS)
    .filter(([boardType]) => boardType !== 'spray')
    .map(([, label]) => label),
];

/**
 * How each protected name is matched (`name-lookalikes.ts`, `ProtectedNameMatch`).
 * Made-up words are refused wherever they appear, spaces and punctuation
 * ignored ("MyKilterLog", "Board-sesh"); Boardsesh and MoonBoard also one letter
 * off ("Bordsesh"). So iLL is also an ordinary phrase, so it is refused as whole
 * words ("So iLL Holds"), never inside a contraction ("So I'll Send It"). Every
 * other one is a brand that is also an ordinary word (tension, woods, decoy,
 * aurora, touchstone, grasshopper): refused on its own or with filler words
 * ("Tension App"), or beside a product word ("Tension Board"), and fine in a
 * name that says something of its own ("Time Under Tension", "Alex Woods"). A
 * board brand added later is a brand-word name until it is listed here.
 */
const PROTECTED_ANYWHERE: ReadonlySet<string> = new Set([
  'Boardsesh',
  'Kilter',
  'MoonBoard',
  'Moon Climbing',
  'Quantum Board',
]);
const PROTECTED_NEAR_MISSES: ReadonlySet<string> = new Set(['Boardsesh', 'MoonBoard']);
const PROTECTED_WHOLE_WORDS: ReadonlySet<string> = new Set(['So iLL']);

/**
 * Words that make a brand a product's name: "Tension Board", "Decoy Board",
 * "Aurora Climbing", "Touchstone Climbing", "TensionBoard", "Auroraclimbing".
 */
export const PARTNER_NAME_PRODUCT_WORDS: readonly string[] = ['Board', 'Boards', 'Climbing'];

/**
 * Words that add nothing to a brand: a name made of a brand and only these
 * (and numbers) is the brand's own name ("Tension App", "Official Tension",
 * "Aurora LLC", "Mytension"). "Gym", "Co", "Training" and "Tracker" are not
 * here: "The Woods Gym", "Woods & Co" and "Tension Tracker" say something of
 * their own.
 */
export const PARTNER_NAME_FILLER_WORDS: readonly string[] = [
  'the',
  'my',
  'official',
  'app',
  'apps',
  'log',
  'logs',
  'logbook',
  'pro',
  'plus',
  'online',
  'mobile',
  'team',
  'hq',
  'inc',
  'llc',
  'ltd',
  'by',
  'for',
  'tm',
  's',
  'ii',
  'iii',
];

function protectedNameMatch(term: string): ProtectedNameMatch {
  if (PROTECTED_ANYWHERE.has(term)) {
    return 'anywhere';
  }
  return PROTECTED_WHOLE_WORDS.has(term) || term.includes(' ') ? 'whole-word' : 'brand-word';
}

export const PARTNER_NAME_RULES: CompiledNameRules = compileNameRules(
  PARTNER_APP_NAME_DENYLIST.map((term) => ({
    term,
    match: protectedNameMatch(term),
    nearMisses: PROTECTED_NEAR_MISSES.has(term),
  })),
  { products: PARTNER_NAME_PRODUCT_WORDS, fillers: PARTNER_NAME_FILLER_WORDS },
);

/** The same rules without Boardsesh itself, for global admins. */
const PARTNER_NAME_RULES_FOR_ADMINS: CompiledNameRules = {
  ...PARTNER_NAME_RULES,
  names: PARTNER_NAME_RULES.names.filter((entry) => entry.term !== 'Boardsesh'),
};

/** The protected name `name` imitates, or null. Global admins may use Boardsesh itself. */
function imitatedProtectedName(name: string, policy: PartnerRegistrationPolicy): CompiledProtectedName | null {
  return partnerNameImitation(name, policy.allowBoardseshBranding ? PARTNER_NAME_RULES_FOR_ADMINS : PARTNER_NAME_RULES);
}

/**
 * A name climbers read on the consent screen, cleaned, or a refusal: 3 to 50
 * characters after trimming and collapsing spaces, nothing invisible, at least
 * one visible letter or number, no control characters, and nothing that reads
 * as a protected name, however disguised (`name-lookalikes.ts`: lookalike
 * letters fold to the letter they imitate, and any other visible character can
 * stand in for a letter). The refusal never names the protected name, so it
 * tells nobody what a lookalike was taken for. Every letter must also be one a
 * name may use: a Latin letter that folds to a-z, or one from an allowed
 * script, and no word mixes Latin, Greek, Cyrillic, Armenian or Georgian letters.
 */
function validateConsentScreenName(
  rawName: unknown,
  field: PartnerNameField,
  missing: string,
  policy: PartnerRegistrationPolicy,
): string {
  const label = field === 'name' ? 'app name' : 'publisher name';
  if (typeof rawName !== 'string') {
    invalid(missing);
  }
  if (CONTROL_OR_FORMAT_CHARACTER.test(rawName)) {
    invalid(`The ${label} cannot contain control characters.`);
  }
  const name = rawName.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (name.length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH) {
    invalid(`The ${label} must be ${NAME_MIN_LENGTH} to ${NAME_MAX_LENGTH} characters.`);
  }
  const letters = partnerNameLetterProblem(name);
  if (letters?.kind === 'invisible') {
    invalid(`The ${label} cannot contain invisible characters.`);
  }
  if (letters?.kind === 'blank') {
    invalid(`The ${label} needs at least one letter or number.`);
  }
  if (imitatedProtectedName(name, policy) !== null) {
    throw new PartnerRegistrationError(
      'name_reserved',
      `The ${label} is too close to a name Boardsesh protects. If you have the right to use it, write to ${PARTNER_SUPPORT_EMAIL}.`,
      { field },
    );
  }
  if (letters?.kind === 'unsupported') {
    invalid(
      `The ${label} cannot use "${letters.character}". Write it in Latin letters, or in one script such as Greek, Cyrillic, Arabic, Hebrew, Devanagari, Thai, Chinese, Japanese or Korean.`,
    );
  }
  if (letters?.kind === 'mixed') {
    invalid(`The ${label} cannot mix Latin, Greek, Cyrillic, Armenian or Georgian letters in one word.`);
  }
  return name;
}

export function validatePartnerAppName(rawName: unknown, policy: PartnerRegistrationPolicy = {}): string {
  return validateConsentScreenName(rawName, 'name', 'Give the app a name.', policy);
}

/**
 * The person or company that makes the app, shown as "Made by". Public, so it
 * follows the app-name rules, including the server-authorized Boardsesh exception.
 */
export function validatePartnerPublisherName(rawName: unknown, policy: PartnerRegistrationPolicy = {}): string {
  return validateConsentScreenName(rawName, 'publisherName', 'Say who makes the app: a person or a company.', policy);
}

/** A consent-screen HTTPS link without credentials. Boardsesh hosts require the server-authorized exception. */
export function validatePartnerAppLink(rawUrl: unknown, label: string, policy: PartnerRegistrationPolicy = {}): string {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > URL_MAX_LENGTH) {
    invalid(`The ${label} must be a URL of 1 to ${URL_MAX_LENGTH} characters.`);
  }
  if (/\s/.test(rawUrl) || CONTROL_OR_FORMAT_CHARACTER.test(rawUrl) || !URL.canParse(rawUrl)) {
    invalid(`The ${label} is not a valid URL.`);
  }
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    invalid(`The ${label} must start with https://.`);
  }
  if (parsed.username || parsed.password) {
    invalid(`The ${label} cannot carry a user name or password.`);
  }
  if (!policy.allowBoardseshBranding && isBoardseshHost(parsed.hostname)) {
    invalid(`The ${label} cannot point at boardsesh.com.`);
  }
  return parsed.href;
}

function validateApplicationType(rawType: unknown): PartnerAppApplicationType {
  const match = PARTNER_APP_APPLICATION_TYPES.find((type) => type === rawType);
  if (!match) {
    invalid('Choose web or native for the app type.');
  }
  return match;
}

function validateAuthMethod(rawMethod: unknown): PartnerAppAuthMethod {
  const match = PARTNER_APP_AUTH_METHODS.find((method) => method === rawMethod);
  if (!match) {
    invalid('Choose none, client_secret_basic or client_secret_post for the token endpoint.');
  }
  return match;
}

/**
 * A new app needs the developer to have accepted the terms the console shows
 * now. An older version is refused too, so a console left open across a terms
 * change asks again instead of recording text the developer never saw.
 */
function validateAcceptedTermsVersion(raw: unknown, termsVersion: string): string {
  if (raw !== termsVersion) {
    invalid('Accept the current Boardsesh developer terms to register an app. Reload the page to see them.');
  }
  return termsVersion;
}

/**
 * The terms version a developer accepts for an app they already have. The same
 * two rules as at registration: nothing while the current terms are a draft,
 * and only the current version, so a console left open across a terms change
 * asks again instead of recording text the developer never saw.
 */
export function normalizeTermsAcceptance(raw: unknown, termsVersion: string): string {
  if (isDraftDeveloperTermsVersion(termsVersion)) {
    throw new PartnerRegistrationError(
      'terms_unpublished',
      'Developer terms are not published yet, so there is nothing to accept. Try again once Boardsesh publishes them.',
    );
  }
  if (raw !== termsVersion) {
    invalid('These are not the current Boardsesh developer terms. Reload the page to see the current ones.');
  }
  return termsVersion;
}

/**
 * `termsVersion` is the deployment's current developer terms. While they are a
 * draft, every registration is refused before anything else is checked.
 */
export function normalizePartnerAppInput(
  raw: Record<string, unknown>,
  termsVersion: string,
  policy: PartnerRegistrationPolicy = {},
): PartnerAppInput {
  if (isDraftDeveloperTermsVersion(termsVersion)) {
    throw new PartnerRegistrationError(
      'terms_unpublished',
      'Developer terms are not published yet, so no app can be registered. Registration opens once Boardsesh publishes them.',
    );
  }
  const applicationType = validateApplicationType(raw.applicationType);
  return {
    name: validatePartnerAppName(raw.name, policy),
    publisherName: validatePartnerPublisherName(raw.publisherName, policy),
    homepageUrl:
      raw.homepageUrl === undefined || raw.homepageUrl === null || raw.homepageUrl === ''
        ? null
        : validatePartnerAppLink(raw.homepageUrl, 'homepage URL', policy),
    privacyPolicyUrl: validatePartnerAppLink(raw.privacyPolicyUrl, 'privacy policy URL', policy),
    applicationType,
    tokenEndpointAuthMethod: validateAuthMethod(raw.tokenEndpointAuthMethod),
    redirectUris: validatePartnerRedirectUris(raw.redirectUris, applicationType, policy),
    acceptedTermsVersion: validateAcceptedTermsVersion(raw.acceptedTermsVersion, termsVersion),
  };
}

/** What an app has now, as stored. An edit that sends a value back unchanged is not checked again. */
export interface PartnerAppCurrentValues {
  name: string | null;
  publisherName: string | null;
  redirectUris: readonly string[];
}

const NO_CURRENT_VALUES: PartnerAppCurrentValues = { name: null, publisherName: null, redirectUris: [] };

/**
 * Validates an edit against the app's stored type, which never changes. A name,
 * publisher or redirect URI the app already has is kept as it is, so rules made
 * stricter after an app registered never lock its developer out of an
 * unrelated edit; anything new meets today's rules.
 */
export function normalizePartnerAppPatch(
  raw: Record<string, unknown>,
  applicationType: PartnerAppApplicationType,
  policy: PartnerRegistrationPolicy = {},
  current: PartnerAppCurrentValues = NO_CURRENT_VALUES,
): PartnerAppPatch {
  const patch: PartnerAppPatch = {};
  if (raw.name !== undefined && raw.name !== null) {
    patch.name =
      current.name !== null && raw.name === current.name ? current.name : validatePartnerAppName(raw.name, policy);
  }
  // Required at registration, so an edit can change it but never clear it.
  if (raw.publisherName !== undefined && raw.publisherName !== null) {
    patch.publisherName =
      current.publisherName !== null && raw.publisherName === current.publisherName
        ? current.publisherName
        : validatePartnerPublisherName(raw.publisherName, policy);
  }
  if (raw.homepageUrl !== undefined) {
    patch.homepageUrl =
      raw.homepageUrl === null || raw.homepageUrl === ''
        ? null
        : validatePartnerAppLink(raw.homepageUrl, 'homepage URL', policy);
  }
  if (raw.privacyPolicyUrl !== undefined && raw.privacyPolicyUrl !== null) {
    patch.privacyPolicyUrl = validatePartnerAppLink(raw.privacyPolicyUrl, 'privacy policy URL', policy);
  }
  if (raw.redirectUris !== undefined && raw.redirectUris !== null) {
    patch.redirectUris = validatePartnerRedirectUris(raw.redirectUris, applicationType, policy, current.redirectUris);
  }
  if (Object.keys(patch).length === 0) {
    invalid('Change at least one field.');
  }
  return patch;
}
