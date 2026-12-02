import { betterAuth } from 'better-auth';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../graphql/errors.ts';
import { AUTH_TABLES, createAuthDb, sessions, users, verifications } from './auth-db.fixture.ts';
import {
  asSetupRefusal,
  authPreset,
  claimInstance,
  createSetupGate,
  createSignInLink,
  isSetUp,
  type MagicLink,
  SETUP_DEFAULTS,
  type SetupGate,
  SetupRefusal,
  setupNotice,
  setupProblem,
  signInLinkUrl,
  signInPlugins,
  spendSignInLink,
} from './index.ts';
import { setupPlugin } from './setup.ts';

const APP_URL = 'https://app.example.com';
const CODE = 'a-code-someone-chose';
const MINUTE_MS = 60_000;
const startedAt = new Date('2026-01-01T00:00:00Z');
const OWNER = { email: 'owner@example.com', name: 'owner' };

let db: Awaited<ReturnType<typeof createAuthDb>>;
let links: MagicLink[];

/**
 * A gate with a code of the operator's.
 *
 * @returns The gate, closed but for that code.
 */
const codeGate = () => createSetupGate({ code: CODE, open: false, startedAt });

/**
 * An instance as an app builds one.
 *
 * @param setup - The gate that decides who may set it up.
 * @returns The better-auth instance.
 */
function build(setup: SetupGate) {
  return betterAuth({
    ...authPreset({
      db,
      tables: AUTH_TABLES,
      secret: 'test-secret-0123456789abcdef0123456789',
      serverUrl: APP_URL,
      appUrl: APP_URL,
    }),
    plugins: [
      ...signInPlugins({
        appUrl: APP_URL,
        deliver: async (link) => void links.push(link),
        oidc: { clientName: 'Test', canPair: () => setup.isAdmitted() },
        setup,
      }),
    ],
  });
}

/**
 * Matches a setup refusal.
 *
 * @param reason - Why it was refused.
 * @param code - The code a client reads.
 * @returns An asymmetric matcher for the error.
 */
const refusedAs = (reason: SetupRefusal, code: ErrorCode) =>
  expect.objectContaining({ extensions: expect.objectContaining({ reason, code }) });

beforeAll(async () => {
  db = await createAuthDb();
});

beforeEach(async () => {
  links = [];
  await db.delete(sessions);
  await db.delete(users);
  await db.delete(verifications);
});

describe('createSetupGate', () => {
  it('makes up a code when the operator set nothing', () => {
    const gate = createSetupGate({ code: '  ', open: false, startedAt });
    expect(gate).toMatchObject({ needsCode: true, endsAt: null });
    expect(gate.generatedCode).toMatch(/^[0-9a-f]{20}$/);
    expect(gate.refusal(gate.generatedCode)).toBeNull();
    expect(gate.refusal(null)).toBe(SetupRefusal.WrongCode);
    expect(gate.refusal('')).toBe(SetupRefusal.WrongCode);
    const other = createSetupGate({ open: false, startedAt });
    expect(other.generatedCode).not.toBe(gate.generatedCode);
  });

  it('takes the code the operator chose, pasted with spaces or not, and no other', () => {
    const gate = codeGate();
    expect(gate.generatedCode).toBeNull();
    expect(gate.refusal(` ${CODE}\n`)).toBeNull();
    expect(gate.refusal(CODE.slice(1))).toBe(SetupRefusal.WrongCode);
  });

  it('lets anyone in while it is open, and nobody after', () => {
    let clock = startedAt.getTime();
    const gate = createSetupGate({ open: true, startedAt }, {}, () => clock);
    expect(gate).toMatchObject({ needsCode: false, generatedCode: null });
    expect(gate.refusal(null)).toBeNull();
    clock += SETUP_DEFAULTS.openMinutes * MINUTE_MS;
    expect(gate.refusal(null)).toBe(SetupRefusal.WindowClosed);
  });

  it('needs the code when both are set', () => {
    const gate = createSetupGate({ code: CODE, open: true, startedAt });
    expect(gate).toMatchObject({ needsCode: true, endsAt: null });
    expect(gate.refusal(null)).toBe(SetupRefusal.WrongCode);
  });

  it('answers for the caller it is running for, and for nobody outside', async () => {
    const gate = codeGate();
    const answers = await Promise.all([
      gate.as(CODE, async () => gate.isAdmitted()),
      gate.as('wrong', async () => gate.isAdmitted()),
    ]);
    expect(answers).toEqual([true, false]);
    expect(gate.isAdmitted()).toBe(false);
  });
});

describe('setupProblem', () => {
  it.each([
    ['nothing set', { open: false, appUrl: APP_URL }, undefined],
    ['a long code on a public address', { code: CODE, open: true, appUrl: APP_URL }, undefined],
    ['a short code', { code: 'short', open: false, appUrl: null }, /SETUP_CODE is shorter/],
    ['open on a public address', { open: true, appUrl: APP_URL }, /OPEN_SETUP .*app\.example\.com/],
    ['open on the LAN', { open: true, appUrl: 'http://nas.local:3005' }, undefined],
    ['open on loopback IPv6', { open: true, appUrl: 'http://[::1]:3005' }, undefined],
    ['open on a public IPv6', { open: true, appUrl: 'http://[2606:4700::1]' }, /OPEN_SETUP/],
    ['open with no address configured', { open: true, appUrl: null }, undefined],
  ])('%s', (_name, environment, expected) => {
    const problem = setupProblem(environment);
    expected === undefined ? expect(problem).toBeUndefined() : expect(problem).toMatch(expected);
  });
});

describe('setupNotice', () => {
  it('holds the code only when the server made it up', () => {
    const made = createSetupGate({ open: false, startedAt });
    expect(setupNotice(made)).toContain(made.generatedCode);
    expect(setupNotice(codeGate())).not.toContain(CODE);
    expect(setupNotice(createSetupGate({ open: true, startedAt }))).toContain('2026-01-01T00:15:00.000Z');
  });
});

describe('claimInstance', () => {
  it('makes the first account, unverified, and signs it in', async () => {
    const gate = codeGate();
    const auth = build(gate);
    expect(await isSetUp(auth)).toBe(false);
    const { token, userId } = await claimInstance(auth, gate, { code: CODE, ...OWNER });
    const session = await auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${token}` }) });
    expect(session?.user).toMatchObject({ id: userId, email: OWNER.email, emailVerified: false });
    expect(await isSetUp(auth)).toBe(true);
    expect(await db.select().from(verifications)).toEqual([]);
  });

  it('refuses a wrong code, and makes nothing', async () => {
    const gate = codeGate();
    const claim = claimInstance(build(gate), gate, { code: 'wrong', ...OWNER });
    await expect(claim).rejects.toEqual(refusedAs(SetupRefusal.WrongCode, ErrorCode.Forbidden));
    expect(await db.select().from(users)).toEqual([]);
  });

  it('refuses a second claim, whatever the code', async () => {
    const gate = codeGate();
    const auth = build(gate);
    await claimInstance(auth, gate, { code: CODE, ...OWNER });
    for (const code of [CODE, 'wrong', null]) {
      const second = claimInstance(auth, gate, { code, email: 'b@example.com', name: 'b' });
      await expect(second).rejects.toEqual(refusedAs(SetupRefusal.AlreadyDone, ErrorCode.Conflict));
    }
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('lets one of many at once through, across processes', async () => {
    const gate = codeGate();
    const processes = [build(gate), build(gate), build(gate)];
    const claims = await Promise.allSettled(
      processes.flatMap((auth, process) =>
        ['x', 'y'].map((name) =>
          claimInstance(auth, gate, { code: CODE, email: `${name}${process}@example.com`, name }),
        ),
      ),
    );
    expect(claims.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('refuses a claim that another one finished ahead of', async () => {
    const gate = codeGate();
    const auth = build(gate);
    await claimInstance(auth, gate, { code: CODE, ...OWNER });
    const { internalAdapter } = await auth.$context;
    // What this claim saw before the other one finished.
    const stale = { $context: Promise.resolve({ internalAdapter, adapter: { count: async () => 0 } }) };
    const late = claimInstance(stale, gate, { code: CODE, email: 'b@example.com', name: 'b' });
    await expect(late).rejects.toEqual(refusedAs(SetupRefusal.AlreadyDone, ErrorCode.Conflict));
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('holds others out while a claim is held, and takes over one a dead process left', async () => {
    const gate = codeGate();
    const auth = build(gate);
    const { internalAdapter } = await auth.$context;
    const hold = (expiresAt: Date) =>
      internalAdapter.reserveVerificationValue({ identifier: 'server-kit:instance-claim', value: 'x', expiresAt });
    await hold(new Date(Date.now() + MINUTE_MS));
    const claim = () => claimInstance(auth, gate, { code: CODE, ...OWNER });
    await expect(claim()).rejects.toEqual(refusedAs(SetupRefusal.InProgress, ErrorCode.Conflict));
    await db.delete(verifications);
    await hold(new Date(Date.now() - MINUTE_MS));
    await expect(claim()).resolves.toHaveProperty('token');
  });
});

describe('before an instance is set up', () => {
  it('emails no link, even while setup is open', async () => {
    const auth = build(createSetupGate({ open: true, startedAt: new Date() }));
    const asked = auth.api.signInMagicLink({ body: { email: 'a@example.com' }, headers: new Headers() });
    const error = await asked.catch(asSetupRefusal);
    expect(error).toEqual(refusedAs(SetupRefusal.Required, ErrorCode.Forbidden));
    expect(links).toEqual([]);
  });

  it('spends no link that was sent before the account was deleted', async () => {
    const gate = createSetupGate({ open: true, startedAt: new Date() });
    const auth = build(gate);
    await claimInstance(auth, gate, { code: null, ...OWNER });
    await auth.api.signInMagicLink({ body: { email: 'new@example.com' }, headers: new Headers() });
    expect(links).toHaveLength(1);
    await db.delete(users);
    const spent = auth.api.magicLinkVerify({ query: { token: links[0]?.token ?? '' }, headers: new Headers() });
    await expect(spent).rejects.toThrow();
    expect(await db.select().from(users)).toEqual([]);
  });

  it('makes no account on the server’s own call without the code', async () => {
    const { internalAdapter } = await build(codeGate()).$context;
    const made = internalAdapter.createUser({ ...OWNER, emailVerified: false }, { method: 'test' });
    expect(await made.catch(asSetupRefusal)).toEqual(refusedAs(SetupRefusal.Required, ErrorCode.Forbidden));
  });

  it('lets a caller with the code pair a provider, and no other', async () => {
    const gate = codeGate();
    const auth = build(gate);
    const list = () => auth.api.listOidcProviders({ headers: new Headers() });
    expect((await gate.as(CODE, list)).canPair).toBe(true);
    expect((await gate.as('wrong', list)).canPair).toBe(false);
    expect((await list()).canPair).toBe(false);
  });

  it('emails links, and makes accounts by them, once it is', async () => {
    const gate = codeGate();
    const auth = build(gate);
    await claimInstance(auth, gate, { code: CODE, ...OWNER });
    await auth.api.signInMagicLink({ body: { email: 'b@example.com' }, headers: new Headers() });
    const { user } = await auth.api.magicLinkVerify({
      query: { token: links[0]?.token ?? '' },
      headers: new Headers(),
    });
    expect(user.email).toBe('b@example.com');
  });
});

describe('setupPlugin', () => {
  it('lets a provider make the first account, and no other endpoint, open or not', async () => {
    const gate = createSetupGate({ open: true, startedAt: new Date() });
    const creating = setupPlugin(gate).init(await build(gate).$context).options.databaseHooks.user.create;
    for (const path of ['/magic-link/verify', '/sign-up/email', '/callback/:id']) {
      await expect(creating.before({}, { path })).rejects.toThrow();
    }
    await expect(creating.before({}, { path: '/sso/callback/:providerId' })).resolves.toBeUndefined();
    await creating.after();
  });
});

describe('signInPlugins with claimSeconds', () => {
  it('holds a claim for as long as the app says', async () => {
    const gate = createSetupGate({ open: true, startedAt: new Date() });
    const { adapter, internalAdapter } = await build(gate).$context;
    const held: Date[] = [];
    const reserveVerificationValue = async ({ expiresAt }: { expiresAt: Date }) => {
      held.push(expiresAt);
      return true;
    };
    const context = { adapter, internalAdapter: { ...internalAdapter, reserveVerificationValue } };
    const plugins = signInPlugins({ appUrl: APP_URL, deliver: undefined, oidc: false, setup: gate, claimSeconds: 600 });
    const plugin = plugins.find(({ id }) => id === 'server-kit-setup');
    const creating = (plugin as ReturnType<typeof setupPlugin>).init(context).options.databaseHooks.user.create;
    const before = Date.now();
    await creating.before({}, { path: '/sso/callback/:providerId' });
    const heldForMs = (held[0]?.getTime() ?? 0) - before;
    expect(heldForMs).toBeGreaterThanOrEqual(600 * 1000 - 1000);
    expect(heldForMs).toBeLessThanOrEqual(600 * 1000 + 1000);
  });
});

describe('setupPlugin, when the claim is let go just after it kept a caller out', () => {
  it.each([
    [
      'answers that setup is in progress',
      '23505',
      expect.objectContaining({ body: expect.objectContaining({ code: SetupRefusal.InProgress }) }),
    ],
    ['passes on any other error', '08006', expect.objectContaining({ cause: { code: '08006' } })],
  ])('%s', async (_name, code, expected) => {
    const gate = createSetupGate({ open: true, startedAt: new Date() });
    const { adapter, internalAdapter } = await build(gate).$context;
    const reserveVerificationValue = async () => {
      throw new Error('Failed query', { cause: { code } });
    };
    const context = { adapter, internalAdapter: { ...internalAdapter, reserveVerificationValue } };
    const creating = setupPlugin(gate).init(context).options.databaseHooks.user.create;
    await expect(creating.before({}, { path: '/sso/callback/:providerId' })).rejects.toEqual(expected);
  });
});

describe('an unverified address', () => {
  it('can be changed until something verifies it', async () => {
    const gate = codeGate();
    const auth = build(gate);
    const { token, userId } = await claimInstance(auth, gate, { code: CODE, ...OWNER });
    const headers = new Headers({ authorization: `Bearer ${token}` });
    await auth.api.changeEmail({ body: { newEmail: 'fixed@example.com' }, headers });
    expect(await db.select().from(users)).toMatchObject([{ email: 'fixed@example.com' }]);
    const { internalAdapter } = await auth.$context;
    await internalAdapter.updateUser(userId, { emailVerified: true });
    await expect(auth.api.changeEmail({ body: { newEmail: 'x@example.com' }, headers })).rejects.toThrow();
    expect(await db.select().from(users)).toMatchObject([{ email: 'fixed@example.com' }]);
  });
});

describe('sign-in links', () => {
  /**
   * An instance with an owner.
   *
   * @returns The instance, and its owner's user id and session token.
   */
  async function owned() {
    const gate = codeGate();
    const auth = build(gate);
    const owner = await claimInstance(auth, gate, { code: CODE, ...OWNER });
    return { auth, owner };
  }

  it('sign their user in with a session of its own, once', async () => {
    const { auth, owner } = await owned();
    const { token } = await createSignInLink(auth, owner.userId);
    const signedIn = await spendSignInLink(auth, token);
    expect(signedIn?.userId).toBe(owner.userId);
    expect(signedIn?.token).not.toBe(owner.token);
    expect(await spendSignInLink(auth, token)).toBeNull();
    expect(await spendSignInLink(auth, 'made-up')).toBeNull();
  });

  it('are spent by one of many at once', async () => {
    const { auth, owner } = await owned();
    const { token } = await createSignInLink(auth, owner.userId);
    const spent = await Promise.all([1, 2, 3, 4].map(() => spendSignInLink(auth, token)));
    expect(spent.filter((result) => result !== null)).toHaveLength(1);
  });

  it('are kept as a hash', async () => {
    const { auth, owner } = await owned();
    const { token } = await createSignInLink(auth, owner.userId);
    expect(JSON.stringify(await db.select().from(verifications))).not.toContain(token);
  });

  it('are refused once they expire, or their user is gone', async () => {
    const { auth, owner } = await owned();
    const expired = await createSignInLink(auth, owner.userId, { signInLinkTtlMinutes: -1 });
    expect(await spendSignInLink(auth, expired.token)).toBeNull();
    const orphan = await createSignInLink(auth, owner.userId);
    await db.delete(users);
    expect(await spendSignInLink(auth, orphan.token)).toBeNull();
  });

  it('open the app with the token where no server sees it', () => {
    const url = new URL(signInLinkUrl(APP_URL, 'abc'));
    expect(url).toMatchObject({ pathname: '/auth/link', search: '', hash: '#token=abc' });
  });
});
