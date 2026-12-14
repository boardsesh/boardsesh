import {
  effects,
  admin,
  environment,
  nativeDatabase,
  barrier,
  bounded,
  waitForLock,
  publicRequest,
  registration,
  privateCommand,
  nativeRegister,
  enforce,
} from './registration-fixture';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vite-plus/test';
import { authEmailVerificationTokens, mobileRefreshTokens, userCredentials, users } from '@boardsesh/db/schema/auth';
import { prepareProjectionUnderUsersTableLock } from '../../backend/src/auth/current-store/email-reservations';
import {
  captureRegistrationContext,
  insertPreEnforcementPasswordIdentity,
} from '../../backend/src/auth/current-store/registration-context';
import { POST as registerPublic } from '../app/api/auth/register/route';

export function registrationConcurrencyCases() {
  it.each([false, true])('serializes actual web/native creation, prepared=%s', async (prepared) => {
    if (prepared) {
      await environment.ownerDatabase.transaction((transaction) =>
        prepareProjectionUnderUsersTableLock(transaction, { projectionId: randomUUID() }),
      );
    }
    const email = `race.${randomUUID()}@example.test`;
    const responses = await Promise.all([
      registerPublic(publicRequest('/api/auth/register', registration(email.toUpperCase()))),
      nativeRegister(email),
    ]);
    expect(responses.map((response) => response.status).sort((left, right) => left - right)).toEqual([201, 409]);
    const accounts = await environment.ownerDatabase.select().from(users).where(eq(users.email, email));
    expect(accounts).toHaveLength(1);
    expect(await environment.ownerDatabase.select().from(userCredentials)).toHaveLength(1);
    expect(await environment.ownerDatabase.select().from(authEmailVerificationTokens)).toHaveLength(1);
    const refresh = await environment.ownerDatabase.select().from(mobileRefreshTokens);
    expect(refresh).toHaveLength(responses[1].status === 201 ? 1 : 0);
  });

  it.each([' ', '\u00a0', '\ufeff'])(
    'finds a live whitespace holder after preparation, whitespace=%j',
    async (padding) => {
      await environment.ownerDatabase.transaction((transaction) =>
        prepareProjectionUnderUsersTableLock(transaction, { projectionId: randomUUID() }),
      );
      await environment.ownerDatabase
        .insert(users)
        .values({ id: randomUUID(), email: `${padding}Stored@Example.test${padding}` });
      const response = await registerPublic(publicRequest('/api/auth/register', registration('stored@example.test')));
      expect(response.status).toBe(409);
      expect(await environment.ownerDatabase.select().from(users)).toHaveLength(1);
      expect(await environment.ownerDatabase.select().from(authEmailVerificationTokens)).toHaveLength(0);
    },
  );

  it.each(['current-store', 'better-auth'] as const)(
    'refuses enforcement during real bcrypt, authority=%s',
    async (authority) => {
      await environment.ownerDatabase.transaction((transaction) =>
        prepareProjectionUnderUsersTableLock(transaction, { projectionId: randomUUID() }),
      );
      const hashed = barrier();
      const release = barrier();
      effects.afterHash = async () => {
        hashed.resolve();
        await release.promise;
      };
      const pending = registerPublic(publicRequest('/api/auth/register', registration()));
      try {
        await bounded(hashed.promise);
        await enforce(authority);
      } finally {
        release.resolve();
      }
      expect((await pending).status).toBe(503);
      expect(await environment.ownerDatabase.select().from(users)).toHaveLength(0);
    },
  );

  it('revalidates native phase after a negative precheck, before answering conflict', async () => {
    const email = 'taken@example.test';
    await environment.ownerDatabase.insert(users).values({ id: randomUUID(), email });
    await environment.ownerDatabase.transaction((transaction) =>
      prepareProjectionUnderUsersTableLock(transaction, { projectionId: randomUUID() }),
    );
    const held = barrier();
    const release = barrier();
    const holder = environment.owner.begin(async (transaction) => {
      await transaction`LOCK TABLE users IN ACCESS EXCLUSIVE MODE`;
      held.resolve();
      await release.promise;
    });
    await bounded(held.promise);
    const pending = nativeRegister(email);
    try {
      await waitForLock('owned-registration-native');
      await enforce('better-auth');
    } finally {
      release.resolve();
      await holder;
    }
    expect((await pending).status).toBe(503);
  });

  it('keeps enforcement behind a participating writer until its commit', async () => {
    await environment.ownerDatabase.transaction((transaction) =>
      prepareProjectionUnderUsersTableLock(transaction, { projectionId: randomUUID() }),
    );
    const inserted = barrier();
    const release = barrier();
    const writing = nativeDatabase.transaction(async (transaction) => {
      const context = await captureRegistrationContext(transaction);
      await insertPreEnforcementPasswordIdentity(
        transaction,
        context,
        'held@example.test',
        { email: 'held@example.test', passwordHash: 'owned-not-an-issued-password' },
        false,
      );
      inserted.resolve();
      await release.promise;
    });
    await bounded(inserted.promise);
    let enforced = false;
    const switching = enforce().then(() => {
      enforced = true;
    });
    try {
      // The operator waits on the shared authority lock, not a user row.
      for (let attempt = 0; attempt < 150; attempt++) {
        const [record] = await admin<
          { waiting: boolean }[]
        >`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND classid=6975 AND objid=2) AS waiting`;
        if (record?.waiting) {
          break;
        }
        if (attempt === 149) {
          throw new Error('Authority switch never waited');
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(enforced).toBe(false);
    } finally {
      release.resolve();
      await writing;
      await switching;
    }
    expect((await privateCommand('register', registration())).response.status).toBe(503);
  });
}
