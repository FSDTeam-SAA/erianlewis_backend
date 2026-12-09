import mongoose from 'mongoose';
import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth, PASSWORD,
} from './helpers.js';

let User;
let AuditLog;
let adminService;

beforeAll(async () => {
  await startTestServer();
  ({ default: User } = await import('../src/entities/auth/auth.model.js'));
  ({ default: AuditLog } = await import('../src/entities/auditLog/auditLog.model.js'));
  adminService = await import('../src/entities/adminAccount/adminAccount.service.js');
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

const session = async (role) => {
  const user = await createUser({ role, firstName: 'Sam', lastName: role });
  const { accessToken } = await login(user.email);
  return { user, token: accessToken };
};

const NEW_ADMIN = {
  firstName: 'Nia', lastName: 'Rolle', email: 'nia@alora.test', password: 'StrongPass1!', role: 'ADMIN',
};

describe('access', () => {
  test('only the super admin can use /admins', async () => {
    const { token: adminToken } = await session('ADMIN');
    const { token: renterToken } = await session('USER');

    expect((await api().get('/api/v1/admins')).status).toBe(401);
    expect((await api().get('/api/v1/admins').set(auth(adminToken))).status).toBe(403);
    expect((await api().post('/api/v1/admins').set(auth(adminToken)).send(NEW_ADMIN)).status).toBe(403);
    expect((await api().get('/api/v1/admins').set(auth(renterToken))).status).toBe(403);
    expect(await User.countDocuments({ email: NEW_ADMIN.email })).toBe(0);
  });
});

describe('create and list', () => {
  test('a created admin can log in and is recorded without the password', async () => {
    const { token } = await session('SUPER_ADMIN');

    const res = await api().post('/api/v1/admins').set(auth(token)).send(NEW_ADMIN);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      firstName: 'Nia', lastName: 'Rolle', email: 'nia@alora.test', role: 'ADMIN', status: 'active', activeSessions: 0,
    });
    expect(res.body.data.password).toBeUndefined();

    const { res: loginRes } = await login(NEW_ADMIN.email, NEW_ADMIN.password);
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.role).toBe('ADMIN');

    const log = await AuditLog.findOne({ action: 'create', 'entity.type': 'admin' });
    expect(log.entity.label).toBe('nia@alora.test');
    expect(log.after.password).toBe('[redacted]');
    expect(JSON.stringify(log)).not.toMatch(/\$2[aby]\$/);
  });

  test('invalid input is refused', async () => {
    const { token } = await session('SUPER_ADMIN');
    const post = (body) => api().post('/api/v1/admins').set(auth(token)).send({ ...NEW_ADMIN, ...body });

    expect((await post({ password: 'short' })).status).toBe(400);
    expect((await post({ role: 'LANDLORD' })).status).toBe(400);
    expect((await post({ email: 'not-an-email' })).status).toBe(400);
    expect((await post({ firstName: '  ' })).status).toBe(400);

    await createUser({ email: 'taken@alora.test' });
    const dup = await post({ email: 'TAKEN@alora.test' });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe('Email already in use');
  });

  test('the list shows admins only, with status and session count', async () => {
    const { user: me, token } = await session('SUPER_ADMIN');
    const other = await createUser({ role: 'ADMIN' });
    await login(other.email);
    await login(other.email);
    await createUser({ role: 'LANDLORD' });
    await createUser({ role: 'ADMIN', deletedAt: new Date() });

    const res = await api().get('/api/v1/admins').set(auth(token));
    expect(res.status).toBe(200);
    const ids = res.body.data.admins.map((a) => a._id);
    expect(ids).toEqual([String(me._id), String(other._id)]); // super admin first
    const row = res.body.data.admins.find((a) => a._id === String(other._id));
    expect(row.activeSessions).toBe(2);
    expect(row.lastActiveAt).toBeTruthy();
    expect(res.body.data.paginationInfo.totalData).toBe(2);

    const filtered = await api().get('/api/v1/admins?role=ADMIN').set(auth(token));
    expect(filtered.body.data.admins.map((a) => a._id)).toEqual([String(other._id)]);
  });
});

describe('edit', () => {
  test('editing records the change; a role change signs the admin out', async () => {
    const { token } = await session('SUPER_ADMIN');
    const target = await createUser({ role: 'ADMIN', firstName: 'Old' });
    const { accessToken: targetToken } = await login(target.email);

    const res = await api().put(`/api/v1/admins/${target._id}`).set(auth(token))
      .send({ firstName: 'New', role: 'SUPER_ADMIN', accountStatus: 'suspended', password: 'ignored-here' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ firstName: 'New', role: 'SUPER_ADMIN', status: 'active', activeSessions: 0 });

    // the old session is gone; the password was not changed by this endpoint
    expect((await api().get('/api/v1/user/me').set(auth(targetToken))).status).toBe(401);
    expect((await login(target.email)).res.status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': target._id, action: 'update' });
    expect(log.changedFields).toEqual(['firstName', 'role']);
    expect(log.before).toEqual({ firstName: 'Old', role: 'ADMIN' });
  });

  test('a super admin cannot change their own role', async () => {
    const { user, token } = await session('SUPER_ADMIN');
    await createUser({ role: 'SUPER_ADMIN' });
    const res = await api().put(`/api/v1/admins/${user._id}`).set(auth(token)).send({ role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('You cannot change your own role');
  });

  test('non-admin accounts cannot be edited here', async () => {
    const { token } = await session('SUPER_ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    expect((await api().put(`/api/v1/admins/${landlord._id}`).set(auth(token)).send({ firstName: 'X' })).status).toBe(404);
    expect((await api().get('/api/v1/admins/not-an-id').set(auth(token))).status).toBe(404);
  });
});

describe('deactivate and activate', () => {
  test('deactivating ends every session and blocks login; activating allows it again', async () => {
    const { token } = await session('SUPER_ADMIN');
    const target = await createUser({ role: 'ADMIN' });
    const { accessToken: t1, refreshToken } = await login(target.email);

    const res = await api().put(`/api/v1/admins/${target._id}/deactivate`).set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('deactivated');

    expect((await api().get('/api/v1/user/me').set(auth(t1))).status).toBe(401);
    expect((await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken })).status).not.toBe(200);
    const blocked = await login(target.email);
    expect(blocked.res.status).toBe(403);
    expect(blocked.res.body.message).toMatch(/suspended/);

    expect((await api().put(`/api/v1/admins/${target._id}/deactivate`).set(auth(token))).status).toBe(400);
    const activated = await api().put(`/api/v1/admins/${target._id}/activate`).set(auth(token));
    expect(activated.body.data.status).toBe('active');
    expect((await login(target.email)).res.status).toBe(200);

    const logs = await AuditLog.find({ 'entity.id': target._id }).sort({ createdAt: 1, _id: 1 });
    expect(logs.map((l) => [l.action, l.after?.accountStatus])).toEqual([
      ['update', 'suspended'],
      ['update', 'active'],
    ]);
  });

  test('a super admin cannot deactivate or delete themselves', async () => {
    const { user, token } = await session('SUPER_ADMIN');
    const d = await api().put(`/api/v1/admins/${user._id}/deactivate`).set(auth(token));
    expect(d.status).toBe(400);
    expect(d.body.message).toBe('You cannot deactivate your own account');
    const del = await api().delete(`/api/v1/admins/${user._id}`).set(auth(token));
    expect(del.status).toBe(400);
    expect(del.body.message).toBe('You cannot delete your own account');
  });

  test('the last active super admin cannot be removed, deactivated or demoted', async () => {
    const only = await createUser({ role: 'SUPER_ADMIN' });
    const someoneElse = new mongoose.Types.ObjectId();
    const msg = 'The platform needs at least one active super admin';

    await expect(adminService.setAdminActiveService(only._id, false, someoneElse)).rejects.toThrow(msg);
    await expect(adminService.deleteAdminService(only._id, someoneElse)).rejects.toThrow(msg);
    await expect(adminService.updateAdminService(only._id, { role: 'ADMIN' }, someoneElse)).rejects.toThrow(msg);

    // with a second active super admin it is allowed
    await createUser({ role: 'SUPER_ADMIN' });
    await expect(adminService.updateAdminService(only._id, { role: 'ADMIN' }, someoneElse)).resolves.toMatchObject({ role: 'ADMIN' });
  });
});

describe('reset password', () => {
  test('sets a new password, ends sessions and logs the change without values', async () => {
    const { token } = await session('SUPER_ADMIN');
    const target = await createUser({ role: 'ADMIN' });
    const { accessToken: old } = await login(target.email);

    expect((await api().put(`/api/v1/admins/${target._id}/reset-password`).set(auth(token)).send({ password: 'short' })).status).toBe(400);
    const res = await api().put(`/api/v1/admins/${target._id}/reset-password`).set(auth(token)).send({ password: 'BrandNew123!' });
    expect(res.status).toBe(200);

    expect((await api().get('/api/v1/user/me').set(auth(old))).status).toBe(401);
    expect((await login(target.email, PASSWORD)).res.status).not.toBe(200);
    expect((await login(target.email, 'BrandNew123!')).res.status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': target._id, action: 'update' });
    expect(log.changedFields).toEqual(['password']);
    expect(log.after.password).toBe('[redacted]');
  });
});

describe('delete', () => {
  test('soft-deletes: record kept, login blocked, hidden from lists, logged as delete', async () => {
    const { token } = await session('SUPER_ADMIN');
    const target = await createUser({ role: 'ADMIN', email: 'gone@alora.test' });
    const { accessToken: old } = await login(target.email);

    const res = await api().delete(`/api/v1/admins/${target._id}`).set(auth(token));
    expect(res.status).toBe(200);

    const stored = await User.findById(target._id);
    expect(stored).not.toBeNull();
    expect(stored.deletedAt).toBeInstanceOf(Date);

    expect((await api().get('/api/v1/user/me').set(auth(old))).status).toBe(401);
    expect((await login(target.email)).res.status).toBe(404);

    const list = await api().get('/api/v1/admins').set(auth(token));
    expect(list.body.data.admins.map((a) => a._id)).not.toContain(String(target._id));
    const legacyList = await api().get('/api/v1/user/all-admins').set(auth(token));
    expect(JSON.stringify(legacyList.body)).not.toContain(String(target._id));

    const log = await AuditLog.findOne({ 'entity.id': target._id });
    expect(log.action).toBe('delete');
    expect(log.summary).toBe('Deleted (record kept, can be restored)');
    expect(log.changedFields).toEqual(['deletedAt']);

    // still selectable in the activity-log filter, and its email is not reusable
    const filters = await api().get('/api/v1/audit-logs/filters').set(auth(token));
    expect(JSON.stringify(filters.body)).toContain('gone@alora.test');
    const reuse = await api().post('/api/v1/admins').set(auth(token)).send({ ...NEW_ADMIN, email: 'gone@alora.test' });
    expect(reuse.status).toBe(409);
    expect(reuse.body.message).toBe('This email belongs to a deleted account');
  });
});

describe('PUT /user/:id/activate (accounts)', () => {
  test('an admin can activate a pending_payment account; it is logged', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment' });

    expect((await login(landlord.email)).res.status).not.toBe(200);
    const res = await api().put(`/api/v1/user/${landlord._id}/activate`).set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.data.accountStatus).toBe('active');
    // Active now, but owners never sign in (M8).
    const after = (await login(landlord.email)).res;
    expect(after.status).toBe(403);
    expect(after.body.message).toMatch(/cannot sign in/);

    const log = await AuditLog.findOne({ 'entity.id': landlord._id });
    expect(log.entity.type).toBe('landlord');
    expect(log.before).toEqual({ accountStatus: 'pending_payment' });
    expect(log.after).toEqual({ accountStatus: 'active' });
  });

  test('also activates suspended accounts; refuses active, admin and non-admin callers', async () => {
    const { token } = await session('ADMIN');
    const suspended = await createUser({ role: 'AGENT', accountStatus: 'suspended' });
    expect((await api().put(`/api/v1/user/${suspended._id}/activate`).set(auth(token))).status).toBe(200);

    const active = await createUser({ role: 'LANDLORD' });
    const again = await api().put(`/api/v1/user/${active._id}/activate`).set(auth(token));
    expect(again.status).toBe(400);
    expect(again.body.message).toBe('Account is already active');

    const admin = await createUser({ role: 'ADMIN', accountStatus: 'suspended' });
    expect((await api().put(`/api/v1/user/${admin._id}/activate`).set(auth(token))).status).toBe(403);

    const { token: renterToken } = await session('USER');
    const pending = await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment' });
    expect((await api().put(`/api/v1/user/${pending._id}/activate`).set(auth(renterToken))).status).toBe(403);
    expect((await User.findById(pending._id)).accountStatus).toBe('pending_payment');
  });

  test('pending_payment accounts are never activated automatically', async () => {
    const pending = await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment' });
    await api().get('/api/v1/islands');
    expect((await User.findById(pending._id)).accountStatus).toBe('pending_payment');
  });
});

describe('report scripts (read-only)', () => {
  test('pending-payment report lists only pending, non-deleted accounts', async () => {
    const { buildPendingPaymentReport } = await import('../scripts/reportPendingPayment.js');
    const a = await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment', email: 'a@pending.test' });
    const b = await createUser({ role: 'AGENT', accountStatus: 'pending_payment', email: 'b@pending.test' });
    await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment', deletedAt: new Date() });
    await createUser({ role: 'LANDLORD', accountStatus: 'active' });

    const before = await User.find().lean();
    const rows = await buildPendingPaymentReport(mongoose.connection.db);
    expect(rows.map((r) => r.id)).toEqual([String(a._id), String(b._id)]);
    expect(rows[0]).toMatchObject({ email: 'a@pending.test', role: 'LANDLORD' });
    expect(await User.find().lean()).toEqual(before); // nothing changed
  });

  test('business-agent report lists AGENT business accounts with their listing counts', async () => {
    const { buildBusinessAgentsReport } = await import('../scripts/reportBusinessAgents.js');
    const biz = await createUser({ role: 'AGENT', entityType: 'business', business: { businessName: 'Isle Realty' } });
    await createUser({ role: 'AGENT', entityType: 'individual' });
    await createUser({ role: 'LANDLORD', entityType: 'business' });
    await createProperty(biz);
    await createProperty(biz);

    const rows = await buildBusinessAgentsReport(mongoose.connection.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: String(biz._id), businessName: 'Isle Realty', listings: 2 });
  });
});
