import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthContext, BetterAuthPlugin } from 'better-auth';
import { APIError, isAPIError } from 'better-auth/api';
import { GraphQLError } from 'graphql';
import { MS_PER_MINUTE, MS_PER_SECOND, SqlState } from '../consts.ts';
import { errorCode } from '../db/errors.ts';
import { isPrivateHost } from '../db/ssl.ts';
import { ErrorCode } from '../graphql/errors.ts';
import { hostnameOf, withDefaults } from '../settings.ts';
import { SETUP_DEFAULTS, type SetupSettings } from './defaults.ts';

/** Bytes in a code the server makes up, which are read out as twice as many letters and digits. */
const GENERATED_CODE_BYTES = 10;
/** better-auth's model names. */
const USER_MODEL = 'user';
const VERIFICATION_MODEL = 'verification';
/** Where the one setup in progress is held. */
const CLAIM_IDENTIFIER = 'server-kit:instance-claim';
/** Where an OIDC provider sends the browser back. Who it lets in is decided at the provider. */
const SSO_CALLBACK_PREFIX = '/sso/callback/';

/** Why setting an instance up was refused: `extensions.reason`, or the code of better-auth's error. */
export const SetupRefusal = {
  /** The code is missing or wrong. */
  WrongCode: 'WRONG_SETUP_CODE',
  /** Setup was open, and its time is up until the next start. */
  WindowClosed: 'SETUP_WINDOW_CLOSED',
  /** Someone else is setting the instance up at this moment. */
  InProgress: 'SETUP_IN_PROGRESS',
  /** The instance has an account already. */
  AlreadyDone: 'ALREADY_SET_UP',
  /** The instance has no account yet, so it has to be set up before anyone signs in this way. */
  Required: 'SETUP_REQUIRED',
} as const;
/** One of the reasons in `SetupRefusal`. */
export type SetupRefusal = (typeof SetupRefusal)[keyof typeof SetupRefusal];

const MESSAGES: Readonly<Record<SetupRefusal, string>> = Object.freeze({
  [SetupRefusal.WrongCode]: 'That is not the setup code.',
  [SetupRefusal.WindowClosed]: 'The time to set this instance up has passed. Restart it to open setup again.',
  [SetupRefusal.InProgress]: 'This instance is being set up by someone else. Try again in a minute.',
  [SetupRefusal.AlreadyDone]: 'This instance is already set up. Sign in instead.',
  [SetupRefusal.Required]: 'This instance has not been set up yet.',
});

/** Who may set up an instance that has no account. */
export interface SetupGateOptions {
  /** `SETUP_CODE`. Empty counts as unset. It wins over `open`, so setting one is always stricter. */
  code?: string | undefined;
  /** `OPEN_SETUP`: anyone who can reach the instance may set it up, for a while after it starts. */
  open: boolean;
  /** When the server started. */
  startedAt: Date;
}

/** The door an instance with no account is set up through. */
export interface SetupGate {
  /** Whether a code is needed. */
  readonly needsCode: boolean;
  /** The code the server made up, for the boot log, or null when there is none or the operator chose it. */
  readonly generatedCode: string | null;
  /** When an open setup closes, or null when a code is needed. */
  readonly endsAt: Date | null;
  /**
   * Why a caller may not set the instance up, or null when they may. It does not ask whether it is already set up.
   *
   * @param code - The code they gave, or null.
   */
  refusal(code: string | null): SetupRefusal | null;
  /**
   * Runs something as a caller with this code. `isAdmitted` answers for them inside it, however deep.
   *
   * @param code - The code they gave, or null.
   * @param run - What to run.
   */
  as<Result>(code: string | null, run: () => Result): Result;
  /** Whether the caller `as` is running for may set the instance up. An app's `canPair` asks it. */
  isAdmitted(): boolean;
}

/**
 * Compares two codes in a time that does not depend on where they differ.
 *
 * @param given - The code a caller gave.
 * @param expected - The instance's.
 * @returns true when they are equal.
 */
function isSameCode(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given.trim()), digest(expected));
}

/**
 * Builds the door an instance with no account is set up through. Build one per process, at boot.
 *
 * @param options - The operator's choice.
 * @param [overrides] - Settings that replace the defaults.
 * @param [now] - The clock, in milliseconds since the epoch. Tests pass their own.
 * @returns The gate.
 */
export function createSetupGate(
  { code, open, startedAt }: SetupGateOptions,
  overrides: Partial<SetupSettings> = {},
  now: () => number = Date.now,
): SetupGate {
  const { openMinutes } = withDefaults(SETUP_DEFAULTS, overrides);
  const chosen = code?.trim() ?? '';
  const hasChosen = chosen !== '';
  const isOpen = open && hasChosen === false;
  const generatedCode = hasChosen || isOpen ? null : randomBytes(GENERATED_CODE_BYTES).toString('hex');
  const expected = generatedCode ?? chosen;
  const endsAt = isOpen ? new Date(startedAt.getTime() + openMinutes * MS_PER_MINUTE) : null;
  const caller = new AsyncLocalStorage<{ code: string | null }>();

  const refusal = (given: string | null): SetupRefusal | null => {
    if (endsAt !== null) {
      return now() < endsAt.getTime() ? null : SetupRefusal.WindowClosed;
    }
    const isRight = given !== null && isSameCode(given, expected);
    return isRight ? null : SetupRefusal.WrongCode;
  };

  return {
    needsCode: isOpen === false,
    generatedCode,
    endsAt,
    refusal,
    as: (given, run) => caller.run({ code: given }, run),
    isAdmitted: () => refusal(caller.getStore()?.code ?? null) === null,
  };
}

/** What `setupProblem` looks at. */
export interface SetupEnvironment extends Pick<SetupGateOptions, 'code' | 'open'> {
  /** Where users reach the app, or null when it is not configured. */
  appUrl: string | null;
}

/**
 * What is wrong with the setup variables, for an app's preflight to refuse to boot on.
 *
 * @param environment - `SETUP_CODE`, `OPEN_SETUP` and `APP_URL`.
 * @param [overrides] - Settings that replace the defaults.
 * @returns A sentence saying how to fix it, without the code, or undefined when nothing is.
 */
export function setupProblem(
  { code, open, appUrl }: SetupEnvironment,
  overrides: Partial<SetupSettings> = {},
): string | undefined {
  const { minCodeLength } = withDefaults(SETUP_DEFAULTS, overrides);
  const chosen = code?.trim() ?? '';
  if (chosen !== '') {
    return chosen.length < minCodeLength
      ? `SETUP_CODE is shorter than ${minCodeLength} characters. Generate one with \`openssl rand -hex 16\`.`
      : undefined;
  }
  const host = open && appUrl !== null ? hostnameOf(appUrl) : null;
  return host === null || isPrivateHost(host)
    ? undefined
    : `OPEN_SETUP lets anyone claim a new instance, and APP_URL (${host}) is public. Set SETUP_CODE instead.`;
}

/**
 * What to log at boot while an instance has no account.
 *
 * @param gate - The instance's gate.
 * @returns One line, which holds the code when the server made it up.
 */
export function setupNotice({ generatedCode, endsAt }: Pick<SetupGate, 'generatedCode' | 'endsAt'>): string {
  if (endsAt !== null) {
    return `OPEN_SETUP is on: anyone who can reach this instance can claim it until ${endsAt.toISOString()}.`;
  }
  return generatedCode === null
    ? 'This instance has no account yet. Open the app and set it up with SETUP_CODE.'
    : `This instance has no account yet. Open the app and set it up with this code: ${generatedCode}`;
}

/** Set while `claimInstance` makes its account, so the hook can tell it from an ordinary sign-up. */
const claiming = new AsyncLocalStorage<true>();

/** What counts accounts. */
export interface AccountCounter {
  adapter: { count(query: { model: string }): Promise<number> };
}

/** The calls setup and sign-in links make on better-auth's own adapter. */
type InternalAdapter = Pick<
  AuthContext['internalAdapter'],
  'createUser' | 'createSession' | 'findUserById' | 'createVerificationValue' | 'consumeVerificationValue'
>;

/** What holding the first account to one caller needs of better-auth's context. */
export interface SetupContext extends AccountCounter {
  adapter: AccountCounter['adapter'] & Pick<AuthContext['adapter'], 'deleteMany'>;
  internalAdapter: Pick<AuthContext['internalAdapter'], 'reserveVerificationValue' | 'deleteVerificationByIdentifier'>;
}

/** The part of an auth instance that setup and sign-in links use, whatever its plugins. */
export interface AuthInstance {
  $context: Promise<AccountCounter & { internalAdapter: InternalAdapter }>;
}

/**
 * Whether an instance has an account.
 *
 * @param context - better-auth's own context.
 * @returns true once the first one exists.
 */
async function hasAccount({ adapter }: AccountCounter): Promise<boolean> {
  return (await adapter.count({ model: USER_MODEL })) > 0;
}

/**
 * Whether an instance has been set up.
 *
 * @param auth - The auth instance.
 * @returns true once it has an account.
 */
export async function isSetUp(auth: AuthInstance): Promise<boolean> {
  return hasAccount(await auth.$context);
}

/**
 * Builds better-auth's error for a refusal.
 *
 * @param reason - Why.
 * @returns The error.
 */
function refused(reason: SetupRefusal): APIError {
  return new APIError('FORBIDDEN', { code: reason, message: MESSAGES[reason] });
}

/**
 * Refuses to email a link from an instance with no account, so that nobody becomes its owner that way.
 *
 * @param context - better-auth's own context.
 * @throws A `SETUP_REQUIRED` error.
 */
export async function refuseLinkBeforeSetup(context: AccountCounter): Promise<void> {
  if ((await hasAccount(context)) === false) {
    throw refused(SetupRefusal.Required);
  }
}

/**
 * Holds the making of the first account to one caller, who was let in.
 *
 * @param gate - The instance's gate.
 * @param [overrides] - Settings that replace the defaults.
 * @returns The plugin.
 *
 * @remarks
 * The first account comes from `claimInstance` or from an OIDC provider's callback, and from nothing else. The claim
 * is held as a row with a key of its own, so that two processes cannot both make one.
 */
export function setupPlugin(gate: SetupGate, overrides: Partial<SetupSettings> = {}) {
  const { claimSeconds } = withDefaults(SETUP_DEFAULTS, overrides);
  return {
    id: 'server-kit-setup',
    init: (context: SetupContext) => {
      const { adapter, internalAdapter } = context;
      const release = () => internalAdapter.deleteVerificationByIdentifier(CLAIM_IDENTIFIER);

      /** Takes the claim, and answers false when another caller has it. */
      const hold = async (expiresAt: Date): Promise<boolean> => {
        try {
          const claim = { identifier: CLAIM_IDENTIFIER, value: CLAIM_IDENTIFIER, expiresAt };
          return await internalAdapter.reserveVerificationValue(claim);
        } catch (error) {
          // It was let go just after it kept this one out, and better-auth found no row to blame.
          if (errorCode(error) === SqlState.UniqueViolation) {
            return false;
          }
          throw error;
        }
      };

      /**
       * better-auth's hook before a user is created: lets the first account in only through setup or a provider, and
       * takes the claim that keeps a second one out.
       *
       * @param _user - The user about to be created.
       * @param [endpoint] - The endpoint creating it, or none for the server's own call.
       * @throws A setup refusal when the account may not be made.
       */
      const before = async (_user: unknown, endpoint?: { path?: string } | null): Promise<void> => {
        if (await hasAccount(context)) {
          // Someone else's claim finished since this one looked.
          if (claiming.getStore() === true) {
            throw refused(SetupRefusal.AlreadyDone);
          }
          return;
        }
        const isFromProvider = endpoint?.path?.startsWith(SSO_CALLBACK_PREFIX) === true;
        // No endpoint: the server's own call, as `claimInstance` makes it.
        const isServerCall = (endpoint ?? null) === null;
        const isFromSetup = isServerCall && gate.isAdmitted();
        const isAllowed = isFromProvider || isFromSetup;
        if (isAllowed === false) {
          throw refused(SetupRefusal.Required);
        }
        const at = new Date();
        // A process that died holding the claim.
        await adapter.deleteMany({
          model: VERIFICATION_MODEL,
          where: [
            { field: 'identifier', value: CLAIM_IDENTIFIER },
            { field: 'expiresAt', operator: 'lt', value: at },
          ],
        });
        const isHeld = await hold(new Date(at.getTime() + claimSeconds * MS_PER_SECOND));
        if (isHeld === false) {
          throw refused(SetupRefusal.InProgress);
        }
        // Someone may have finished between the first look and the claim.
        if (await hasAccount(context)) {
          await release();
          throw refused(SetupRefusal.AlreadyDone);
        }
      };

      return { options: { databaseHooks: { user: { create: { before, after: release } } } } };
    },
  } satisfies BetterAuthPlugin;
}

/** What a claim is made with. */
export interface Claim {
  /** The caller's code, or null. */
  code: string | null;
  /** The normalized address. */
  email: string;
  name: string;
}

/** A signed-in session. */
export interface SignedIn {
  /** The bearer token. */
  token: string;
  userId: string;
}

/** The codes a refusal is answered with. */
const REFUSAL_CODES: Readonly<Record<SetupRefusal, ErrorCode>> = Object.freeze({
  [SetupRefusal.WrongCode]: ErrorCode.Forbidden,
  [SetupRefusal.WindowClosed]: ErrorCode.Forbidden,
  [SetupRefusal.InProgress]: ErrorCode.Conflict,
  [SetupRefusal.AlreadyDone]: ErrorCode.Conflict,
  [SetupRefusal.Required]: ErrorCode.Forbidden,
});

/**
 * The GraphQL error for a refusal.
 *
 * @param reason - Why.
 * @returns The error, with the reason in its extensions.
 */
export function setupRefused(reason: SetupRefusal): GraphQLError {
  return new GraphQLError(MESSAGES[reason], { extensions: { code: REFUSAL_CODES[reason], reason } });
}

/**
 * Makes an instance's first account and signs it in. Throttle the caller first.
 *
 * @param auth - The auth instance, built with `setupPlugin`.
 * @param gate - The same gate.
 * @param claim - Who is claiming it.
 * @returns The session.
 * @throws FORBIDDEN or CONFLICT, with a `SetupRefusal` as `extensions.reason`.
 *
 * @remarks
 * The address is unverified: nothing has shown it is the caller's. They can change it until a link or a provider does.
 */
export async function claimInstance(
  auth: AuthInstance,
  gate: SetupGate,
  { code, email, name }: Claim,
): Promise<SignedIn> {
  const { internalAdapter } = await auth.$context;
  if (await isSetUp(auth)) {
    throw setupRefused(SetupRefusal.AlreadyDone);
  }
  const refusal = gate.refusal(code);
  if (refusal !== null) {
    throw setupRefused(refusal);
  }
  try {
    const user = await gate.as(code, () =>
      claiming.run(true, () => internalAdapter.createUser({ email, name, emailVerified: false }, { method: 'setup' })),
    );
    const session = await internalAdapter.createSession(user.id);
    return { token: session.token, userId: user.id };
  } catch (error) {
    throw asSetupRefusal(error);
  }
}

/**
 * Turns better-auth's error for a refusal into the GraphQL one. Any other error is answered as it is.
 *
 * @param error - What was thrown.
 * @returns What to throw.
 */
export function asSetupRefusal(error: unknown): unknown {
  const reason = isAPIError(error) ? error.body?.code : undefined;
  const refusal = Object.values(SetupRefusal).find((known) => known === reason);
  return refusal === undefined ? error : setupRefused(refusal);
}
