import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, login, auth,
} from './helpers.js';

let User;

beforeAll(async () => {
  await startTestServer();
  ({ default: User } = await import('../src/entities/auth/auth.model.js'));
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

describe('admin route protection', () => {
  test('a renter gets 403 on admin routes and the handler does not run', async () => {
    const renter = await createUser();
    const victim = await createUser();
    const { accessToken } = await login(renter.email);

    const list = await api().get('/api/v1/user/all-accounts').set(auth(accessToken));
    expect(list.status).toBe(403);

    const del = await api().delete(`/api/v1/user/${victim._id}`).set(auth(accessToken));
    expect(del.status).toBe(403);
    expect(await User.findById(victim._id)).not.toBeNull();
  });

  test('ADMIN and SUPER_ADMIN can use admin routes', async () => {
    for (const role of ['ADMIN', 'SUPER_ADMIN']) {
      const admin = await createUser({ role });
      const { accessToken } = await login(admin.email);
      const res = await api().get('/api/v1/user/all-accounts').set(auth(accessToken));
      expect(res.status).toBe(200);
    }
  });

  test('accounts table hides admins and super admins', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    await createUser({ role: 'ADMIN' });
    const renter = await createUser();
    const { accessToken } = await login(admin.email);
    const res = await api().get('/api/v1/user/all-accounts').set(auth(accessToken));
    const emails = res.body.data.accounts.map((a) => a.email);
    expect(emails).toEqual([renter.email]);
  });

  test('GET /categories/admin requires an admin', async () => {
    const renter = await createUser();
    const { accessToken } = await login(renter.email);
    const res = await api().get('/api/v1/categories/admin').set(auth(accessToken));
    expect(res.status).toBe(403);
  });

  test('a renter cannot create a property', async () => {
    const renter = await createUser();
    const { accessToken } = await login(renter.email);
    const res = await api().post('/api/v1/rental-properties').set(auth(accessToken)).send({});
    expect(res.status).toBe(403);
  });

  test('POST /auth/confirm-payment no longer exists', async () => {
    const pending = await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment' });
    const res = await api().post('/api/v1/auth/confirm-payment').send({ userId: pending._id });
    expect(res.status).toBe(404);
    expect((await User.findById(pending._id)).accountStatus).toBe('pending_payment');
  });
});

describe('admin user update', () => {
  test('ignores role/status changes and hashes a new password', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const target = await createUser();
    const { accessToken } = await login(admin.email);

    const res = await api()
      .put(`/api/v1/user/${target._id}`)
      .set(auth(accessToken))
      .send({ firstName: 'Changed', role: 'ADMIN', accountStatus: 'suspended', password: 'NewPassword1!' });

    expect(res.status).toBe(200);
    const stored = await User.findById(target._id).select('+password');
    expect(stored.firstName).toBe('Changed');
    expect(stored.role).toBe('USER');
    expect(stored.accountStatus).toBe('active');
    expect(stored.password).not.toBe('NewPassword1!');
    expect((await login(target.email, 'NewPassword1!')).res.status).toBe(200);
  });

  test('rejects a short password, a duplicate email, and admin targets', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const other = await createUser();
    const target = await createUser();
    const otherAdmin = await createUser({ role: 'SUPER_ADMIN' });
    const { accessToken } = await login(admin.email);

    const short = await api().put(`/api/v1/user/${target._id}`).set(auth(accessToken)).send({ password: 'abc' });
    expect(short.status).toBe(400);

    const dup = await api().put(`/api/v1/user/${target._id}`).set(auth(accessToken)).send({ email: other.email });
    expect(dup.status).toBe(400);

    const adminEdit = await api().put(`/api/v1/user/${otherAdmin._id}`).set(auth(accessToken)).send({ firstName: 'X' });
    expect(adminEdit.status).toBe(403);

    const adminDelete = await api().delete(`/api/v1/user/${otherAdmin._id}`).set(auth(accessToken));
    expect(adminDelete.status).toBe(403);
    expect(await User.findById(otherAdmin._id)).not.toBeNull();
  });
});

describe('concurrent sessions', () => {
  test('two logins of the same account both stay valid', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const a = await login(admin.email);
    const b = await login(admin.email);

    expect((await api().get('/api/v1/user/all-accounts').set(auth(a.accessToken))).status).toBe(200);
    expect((await api().get('/api/v1/user/all-accounts').set(auth(b.accessToken))).status).toBe(200);

    // The first session can still refresh after the second login.
    const refreshA = await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken: a.refreshToken });
    expect(refreshA.status).toBe(200);
  });

  test('two different admins are logged in at the same time', async () => {
    const one = await createUser({ role: 'ADMIN' });
    const two = await createUser({ role: 'ADMIN' });
    const a = await login(one.email);
    const b = await login(two.email);
    expect((await api().get('/api/v1/user/all-accounts').set(auth(a.accessToken))).status).toBe(200);
    expect((await api().get('/api/v1/user/all-accounts').set(auth(b.accessToken))).status).toBe(200);
  });

  test('logout ends only that session', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const a = await login(admin.email);
    const b = await login(admin.email);

    expect((await api().post('/api/v1/auth/logout').set(auth(a.accessToken))).status).toBe(200);

    expect((await api().get('/api/v1/user/all-accounts').set(auth(a.accessToken))).status).toBe(401);
    expect((await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken: a.refreshToken })).status).toBe(400);
    expect((await api().get('/api/v1/user/all-accounts').set(auth(b.accessToken))).status).toBe(200);
  });

  test('a refresh token can be used once (rotation)', async () => {
    const user = await createUser();
    const a = await login(user.email);
    const first = await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken: a.refreshToken });
    expect(first.status).toBe(200);
    expect(first.body.data.refreshToken).not.toBe(a.refreshToken);
    const again = await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken: a.refreshToken });
    expect(again.status).toBe(400);
  });

  test('sessions per account are capped', async () => {
    const { MAX_SESSIONS } = await import('../src/lib/session.js');
    const user = await createUser();
    for (let i = 0; i < MAX_SESSIONS + 3; i += 1) await login(user.email);
    const stored = await User.findById(user._id).select('+sessions');
    expect(stored.sessions).toHaveLength(MAX_SESSIONS);
  });

  test('a legacy single refresh token still refreshes once and becomes a session', async () => {
    const user = await createUser();
    const legacy = user.generateRefreshToken({ _id: user._id, role: user.role });
    await User.updateOne({ _id: user._id }, { $set: { refreshToken: legacy } });

    const res = await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken: legacy });
    expect(res.status).toBe(200);
    const stored = await User.findById(user._id).select('+sessions +refreshToken');
    expect(stored.sessions).toHaveLength(1);
    expect(stored.refreshToken).toBe('');
  });
});

describe('blocked accounts', () => {
  test('soft-deleted and profile-only accounts cannot log in', async () => {
    const deleted = await createUser({ role: 'ADMIN', deletedAt: new Date() });
    const profileOnly = await createUser({ role: 'AGENCY', loginEnabled: false });
    expect((await login(deleted.email)).res.status).toBe(404);
    expect((await login(profileOnly.email)).res.status).toBe(404);
  });

  test('an existing token stops working once the account is soft-deleted', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const { accessToken } = await login(admin.email);
    await User.updateOne({ _id: admin._id }, { $set: { deletedAt: new Date() } });
    expect((await api().get('/api/v1/user/all-accounts').set(auth(accessToken))).status).toBe(401);
  });

  test('forgot-password ignores profile-only accounts', async () => {
    const profileOnly = await createUser({ role: 'AGENCY', loginEnabled: false });
    const res = await api().post('/api/v1/auth/forget-password').send({ email: profileOnly.email });
    expect(res.status).toBe(400);
  });
});

