import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth,
} from './helpers.js';

let AuditLog;
let RentalProperty;

beforeAll(async () => {
  await startTestServer();
  ({ default: AuditLog } = await import('../src/entities/auditLog/auditLog.model.js'));
  ({ default: RentalProperty } = await import('../src/entities/rentalProperty/rentalProperty.model.js'));
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

const adminSession = async (role = 'ADMIN') => {
  const admin = await createUser({ role, firstName: 'Ann', lastName: role });
  const { accessToken } = await login(admin.email);
  return { admin, token: accessToken };
};

describe('central recording — accounts', () => {
  test('an admin update records actor, IP, changed fields and before/after values', async () => {
    const { admin, token } = await adminSession();
    const target = await createUser({ firstName: 'Old', phone: '111' });

    const res = await api().put(`/api/v1/user/${target._id}`).set(auth(token))
      .set('User-Agent', 'jest-agent').send({ firstName: 'New', phone: '222' });
    expect(res.status).toBe(200);

    const logs = await AuditLog.find({ 'entity.id': target._id });
    expect(logs).toHaveLength(1);
    const [log] = logs;
    expect(log.action).toBe('update');
    expect(log.entity.type).toBe('user');
    expect(log.entity.label).toBe(target.email);
    expect(String(log.actor.userId)).toBe(String(admin._id));
    expect(log.actor.role).toBe('ADMIN');
    expect(log.actor.name).toBe('Ann ADMIN');
    expect(log.changedFields).toEqual(['firstName', 'phone']);
    expect(log.before).toEqual({ firstName: 'Old', phone: '111' });
    expect(log.after).toEqual({ firstName: 'New', phone: '222' });
    expect(log.ip).toBeTruthy();
    expect(log.userAgent).toBe('jest-agent');
    expect(log.createdAt).toBeInstanceOf(Date);
  });

  test('a password change is recorded without its value', async () => {
    const { token } = await adminSession();
    const target = await createUser();
    await api().put(`/api/v1/user/${target._id}`).set(auth(token)).send({ password: 'AnotherPass1!' });

    const log = await AuditLog.findOne({ 'entity.id': target._id });
    expect(log.changedFields).toEqual(['password']);
    expect(log.before.password).toBe('[redacted]');
    expect(log.after.password).toBe('[redacted]');
    expect(JSON.stringify(log)).not.toMatch(/\$2[aby]\$/); // no bcrypt hash anywhere
  });

  test('suspending an account is recorded as an update of accountStatus', async () => {
    const { token } = await adminSession('SUPER_ADMIN');
    const target = await createUser({ role: 'LANDLORD' });
    expect((await api().put(`/api/v1/user/${target._id}/suspend`).set(auth(token))).status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': target._id });
    expect(log.entity.type).toBe('landlord');
    expect(log.actor.role).toBe('SUPER_ADMIN');
    expect(log.before).toEqual({ accountStatus: 'active' });
    expect(log.after).toEqual({ accountStatus: 'suspended' });
  });

  test('deleting an account keeps a snapshot without secrets', async () => {
    const { token } = await adminSession();
    const target = await createUser({ firstName: 'Gone' });
    expect((await api().delete(`/api/v1/user/${target._id}`).set(auth(token))).status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': target._id });
    expect(log.action).toBe('delete');
    expect(log.before.email).toBe(target.email);
    expect(log.before.firstName).toBe('Gone');
    expect(log.before.password).toBe('[redacted]');
    expect(log.before.sessions).toBeUndefined();
  });

  test('actions by non-admins and session housekeeping are not recorded', async () => {
    const renter = await createUser();
    const { accessToken } = await login(renter.email);
    await api().put('/api/v1/user/me').set(auth(accessToken)).send({ firstName: 'Self' });

    const { token } = await adminSession();
    await api().post('/api/v1/auth/logout').set(auth(token)); // only sessions change

    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

describe('central recording — listings', () => {
  test('disable, bulk enable and bulk delete are recorded per listing', async () => {
    const { token } = await adminSession();
    const owner = await createUser({ role: 'LANDLORD' });
    const p1 = await createProperty(owner);
    const p2 = await createProperty(owner);

    expect((await api().put(`/api/v1/rental-properties/admin/${p1._id}/disable`).set(auth(token))).status).toBe(200);
    let log = await AuditLog.findOne({ 'entity.id': p1._id });
    expect(log.entity.type).toBe('property');
    expect(log.entity.label).toBe(p1.basicInformation.propertyTitle);
    expect(log.after).toEqual({ status: 'disabled' });

    await api().put('/api/v1/rental-properties/admin/bulk/enable').set(auth(token)).send({ ids: [String(p1._id), String(p2._id)] });
    // p2 was already active → nothing changed → no entry for it
    expect(await AuditLog.countDocuments({ 'entity.id': p2._id })).toBe(0);
    expect(await AuditLog.countDocuments({ 'entity.id': p1._id, action: 'update' })).toBe(2);

    await api().delete('/api/v1/rental-properties/admin/bulk/delete').set(auth(token)).send({ ids: [String(p1._id), String(p2._id)] });
    const deletes = await AuditLog.find({ action: 'delete' });
    expect(deletes).toHaveLength(2);
    expect(deletes.map((d) => d.before['basicInformation.propertyTitle']).sort())
      .toEqual([p1.basicInformation.propertyTitle, p2.basicInformation.propertyTitle].sort());
    expect(await RentalProperty.countDocuments()).toBe(0);
  });

  test('a multipart (file-upload) edit by an admin is recorded', async () => {
    const { token } = await adminSession();
    const owner = await createUser({ role: 'LANDLORD' });
    const property = await createProperty(owner);

    const res = await api().put(`/api/v1/rental-properties/${property._id}`).set(auth(token))
      .field('basicInformation', JSON.stringify({ monthlyRent: 1800 }))
      .field('location', JSON.stringify({ address: '1 Bay St', lat: 25.06, lng: -77.34 }));
    expect(res.status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': property._id });
    expect(log).not.toBeNull();
    expect(log.changedFields).toContain('basicInformation.monthlyRent');
    expect(log.after['basicInformation.monthlyRent']).toBe(1800);
  });

  test('an admin viewing a listing (view counter) is not recorded', async () => {
    const { token } = await adminSession();
    const owner = await createUser({ role: 'LANDLORD' });
    const property = await createProperty(owner);
    await api().get(`/api/v1/rental-properties/${property._id}`).set(auth(token));
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

describe('activity log API', () => {
  test('only the super admin can read or export the log', async () => {
    const { token: adminToken } = await adminSession('ADMIN');
    const { token: superToken } = await adminSession('SUPER_ADMIN');

    expect((await api().get('/api/v1/audit-logs').set(auth(adminToken))).status).toBe(403);
    expect((await api().get('/api/v1/audit-logs/filters').set(auth(adminToken))).status).toBe(403);
    expect((await api().get('/api/v1/export/audit-logs').set(auth(adminToken))).status).toBe(403);
    expect((await api().get('/api/v1/audit-logs').set(auth(superToken))).status).toBe(200);
    expect((await api().get('/api/v1/export/audit-logs').set(auth(superToken))).status).toBe(200);
  });

  test('filters by admin, action, entity type, date range and search; paginates', async () => {
    const { admin: a1, token: t1 } = await adminSession('ADMIN');
    const { admin: a2, token: t2 } = await adminSession('SUPER_ADMIN');
    const renter = await createUser({ firstName: 'Rita' });
    const landlord = await createUser({ role: 'LANDLORD' });

    await api().put(`/api/v1/user/${renter._id}`).set(auth(t1)).send({ firstName: 'Rita2' });
    await api().put(`/api/v1/user/${landlord._id}/suspend`).set(auth(t2));
    await api().delete(`/api/v1/user/${renter._id}`).set(auth(t2));

    const get = (query) => api().get('/api/v1/audit-logs').query(query).set(auth(t2));

    expect((await get({})).body.data.logs).toHaveLength(3);
    expect((await get({ actorId: String(a1._id) })).body.data.logs).toHaveLength(1);
    expect((await get({ actorId: String(a2._id) })).body.data.logs).toHaveLength(2);
    expect((await get({ action: 'delete' })).body.data.logs).toHaveLength(1);
    expect((await get({ entityType: 'landlord' })).body.data.logs).toHaveLength(1);
    expect((await get({ entityId: String(renter._id) })).body.data.logs).toHaveLength(2);
    expect((await get({ search: landlord.email })).body.data.logs).toHaveLength(1);

    const today = new Date().toISOString().slice(0, 10);
    expect((await get({ from: today, to: today })).body.data.logs).toHaveLength(3);
    expect((await get({ to: '2000-01-01' })).body.data.logs).toHaveLength(0);
    expect((await get({ from: 'not-a-date' })).status).toBe(400);
    expect((await get({ actorId: 'nope' })).status).toBe(400);

    const page1 = (await get({ limit: 2, page: 1 })).body.data;
    expect(page1.logs).toHaveLength(2);
    expect(page1.paginationInfo.totalData).toBe(3);
    expect((await get({ limit: 2, page: 2 })).body.data.logs).toHaveLength(1);

    // newest first
    expect(page1.logs[0].action).toBe('delete');
  });

  test('filters endpoint lists admins, including deleted ones', async () => {
    const { token } = await adminSession('SUPER_ADMIN');
    const gone = await createUser({ role: 'ADMIN', deletedAt: new Date() });
    const res = await api().get('/api/v1/audit-logs/filters').set(auth(token));
    expect(res.status).toBe(200);
    const actor = res.body.data.actors.find((a) => a.email === gone.email);
    expect(actor.deleted).toBe(true);
    expect(res.body.data.actions).toEqual(expect.arrayContaining(['create', 'update', 'delete']));
    expect(res.body.data.entityTypes).toEqual(expect.arrayContaining(['landlord', 'agency', 'agent', 'property', 'admin']));
  });
});

describe('command centre', () => {
  test('recent activity is returned to the super admin only', async () => {
    const { token: adminToken } = await adminSession('ADMIN');
    const { token: superToken } = await adminSession('SUPER_ADMIN');
    const target = await createUser();
    await api().put(`/api/v1/user/${target._id}`).set(auth(adminToken)).send({ firstName: 'Z' });

    const asAdmin = await api().get('/api/v1/command-centre').set(auth(adminToken));
    const asSuper = await api().get('/api/v1/command-centre').set(auth(superToken));
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.body.data.recentActivity).toEqual([]);
    expect(asSuper.body.data.recentActivity.length).toBeGreaterThan(0);
  });
});

describe('helper-based entries', () => {
  test('use the real admin identity and IP from the request', async () => {
    const { admin, token } = await adminSession('SUPER_ADMIN');
    await api().get('/api/v1/export/accounts').set(auth(token));
    const log = await AuditLog.findOne({ action: 'data_export' });
    expect(String(log.actor.userId)).toBe(String(admin._id));
    expect(log.actor.role).toBe('SUPER_ADMIN');
    expect(log.ip).toBeTruthy();
  });
});
