import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth,
} from './helpers.js';

// M1b: field-level activity logging for islands, categories, reviews and settings.

let AuditLog;
let Island;
let Category;
let Review;
let Settings;

beforeAll(async () => {
  await startTestServer();
  ({ default: AuditLog } = await import('../src/entities/auditLog/auditLog.model.js'));
  ({ default: Island } = await import('../src/entities/island/island.model.js'));
  ({ default: Category } = await import('../src/entities/category/category.model.js'));
  ({ default: Review } = await import('../src/entities/review/review.model.js'));
  ({ default: Settings } = await import('../src/entities/settings/settings.model.js'));
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

const adminSession = async (role = 'ADMIN') => {
  const admin = await createUser({ role, firstName: 'Ann', lastName: role });
  const { accessToken } = await login(admin.email);
  return { admin, token: accessToken };
};

// Reviews need a property and a renter; created without a request, so they are not logged.
const createReview = async (overrides = {}) => {
  const landlord = await createUser({ role: 'LANDLORD' });
  const renter = await createUser();
  const property = await createProperty(landlord);
  return Review.create({ property: property._id, user: renter._id, rating: 4, comment: 'Nice place', ...overrides });
};

describe('islands', () => {
  test('create, update and delete are each recorded with values', async () => {
    const { admin, token } = await adminSession();

    const created = await api().post('/api/v1/islands').set(auth(token)).send({ name: 'Exuma' });
    expect(created.status).toBeLessThan(300);
    const island = await Island.findOne({ name: 'Exuma' });

    await api().put(`/api/v1/islands/${island._id}`).set(auth(token)).send({ name: 'Great Exuma' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    await api().delete(`/api/v1/islands/${island._id}`).set(auth(token))
      .expect((r) => expect(r.status).toBeLessThan(300));

    const logs = await AuditLog.find({ 'entity.id': island._id }).sort({ createdAt: 1, _id: 1 });
    expect(logs.map((l) => l.action)).toEqual(['create', 'update', 'delete']);
    logs.forEach((l) => {
      expect(l.entity.type).toBe('island');
      expect(String(l.actor.userId)).toBe(String(admin._id));
    });

    const [create, update, del] = logs;
    expect(create.after).toEqual({ name: 'Exuma' });
    expect(update.changedFields).toEqual(['name']);
    expect(update.before).toEqual({ name: 'Exuma' });
    expect(update.after).toEqual({ name: 'Great Exuma' });
    expect(update.entity.label).toBe('Great Exuma');
    expect(del.before).toEqual({ name: 'Great Exuma' });
    expect(del.entity.label).toBe('Great Exuma');
  });

  test('changes made outside an admin request are not recorded', async () => {
    await Island.create({ name: 'Andros' });
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

describe('categories', () => {
  test('create, update and delete are each recorded with values', async () => {
    const { token } = await adminSession('SUPER_ADMIN');

    await api().post('/api/v1/categories/admin').set(auth(token)).send({ name: 'Condo' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    const category = await Category.findOne({ name: 'Condo' });

    await api().put(`/api/v1/categories/admin/${category._id}`).set(auth(token)).send({ status: 'inactive' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    await api().delete(`/api/v1/categories/admin/${category._id}`).set(auth(token))
      .expect((r) => expect(r.status).toBeLessThan(300));

    const logs = await AuditLog.find({ 'entity.id': category._id }).sort({ createdAt: 1, _id: 1 });
    expect(logs.map((l) => l.action)).toEqual(['create', 'update', 'delete']);
    expect(logs.every((l) => l.entity.type === 'category' && l.entity.label === 'Condo')).toBe(true);
    expect(logs[0].actor.role).toBe('SUPER_ADMIN');
    expect(logs[0].after).toEqual({ name: 'Condo', status: 'active' });
    expect(logs[1].changedFields).toEqual(['status']);
    expect(logs[1].before).toEqual({ status: 'active' });
    expect(logs[1].after).toEqual({ status: 'inactive' });
    expect(logs[2].before).toEqual({ name: 'Condo', status: 'inactive' });
  });

  test('an update that changes nothing is not recorded', async () => {
    const { token } = await adminSession();
    const category = await Category.create({ name: 'Villa' });
    await api().put(`/api/v1/categories/admin/${category._id}`).set(auth(token)).send({ name: 'Villa' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    expect(await AuditLog.countDocuments({ 'entity.id': category._id })).toBe(0);
  });
});

describe('reviews', () => {
  test('hiding a review is recorded as an update of status', async () => {
    const { token } = await adminSession();
    const review = await createReview();

    const res = await api().patch(`/api/v1/reviews/${review._id}/toggle`).set(auth(token));
    expect(res.status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': review._id });
    expect(log.action).toBe('update');
    expect(log.entity.type).toBe('review');
    expect(log.entity.label).toContain('Nice place');
    expect(log.changedFields).toEqual(['status']);
    expect(log.before).toEqual({ status: 'visible' });
    expect(log.after).toEqual({ status: 'hidden' });
  });

  test('an admin delete stores the whole removed review', async () => {
    const { token } = await adminSession();
    const review = await createReview({ comment: 'Spam' });

    await api().delete(`/api/v1/reviews/admin/${review._id}`).set(auth(token))
      .expect((r) => expect(r.status).toBeLessThan(300));

    const log = await AuditLog.findOne({ 'entity.id': review._id });
    expect(log.action).toBe('delete');
    expect(log.before).toMatchObject({ rating: 4, comment: 'Spam', status: 'visible' });
    expect(log.before.user).toBe(String(review.user));
  });

  test('bulk hide and bulk delete record one entry per review', async () => {
    const { token } = await adminSession();
    const a = await createReview({ comment: 'A' });
    const b = await createReview({ comment: 'B' });
    const ids = [String(a._id), String(b._id)];

    await api().put('/api/v1/reviews/bulk/hide').set(auth(token)).send({ ids })
      .expect((r) => expect(r.status).toBe(200));
    await api().delete('/api/v1/reviews/bulk/delete').set(auth(token)).send({ ids })
      .expect((r) => expect(r.status).toBe(200));

    const updates = await AuditLog.find({ 'entity.type': 'review', action: 'update' });
    expect(updates.map((l) => String(l.entity.id)).sort()).toEqual([...ids].sort());
    expect(updates.every((l) => l.after.status === 'hidden')).toBe(true);

    const deletes = await AuditLog.find({ 'entity.type': 'review', action: 'delete' });
    expect(deletes.map((l) => String(l.entity.id)).sort()).toEqual([...ids].sort());
    expect(await Review.countDocuments()).toBe(0);
  });

  test("a renter editing their own review is not recorded", async () => {
    const review = await createReview();
    const renter = await (await import('../src/entities/auth/auth.model.js')).default.findById(review.user);
    const { accessToken } = await login(renter.email);

    await api().put(`/api/v1/reviews/${review._id}`).set(auth(accessToken)).send({ rating: 5, comment: 'Great' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    expect(await Review.findById(review._id).then((r) => r.rating)).toBe(5);
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

describe('settings', () => {
  test('a section update records the changed fields, with long text shortened', async () => {
    const { token } = await adminSession();
    await Settings.create({ singleton: true }); // existing settings, created without a request

    const longText = 'T'.repeat(5000);
    const res = await api().put('/api/v1/settings/termsOfService').set(auth(token)).send({ content: longText });
    expect(res.status).toBe(200);

    const logs = await AuditLog.find({ 'entity.type': 'platform_config' });
    expect(logs).toHaveLength(1);
    const [log] = logs;
    expect(log.action).toBe('update');
    expect(log.entity.label).toBe('Platform settings');
    expect(log.changedFields).toEqual(expect.arrayContaining(['termsOfService.content', 'termsOfService.isConfigured']));
    expect(log.changedFields).not.toContain('updatedBy');
    expect(log.after['termsOfService.content'].length).toBeLessThan(2100);
    expect(log.after['termsOfService.content']).toMatch(/\[5000 characters, shortened\]$/);
    expect(log.after['termsOfService.isConfigured']).toBe(true);

    // the stored setting itself is not shortened
    const saved = await Settings.findOne({ singleton: true });
    expect(saved.termsOfService.content).toHaveLength(5000);
  });

  test('a contact-support update records before and after values', async () => {
    const { token } = await adminSession();
    await Settings.create({ singleton: true });

    await api().put('/api/v1/settings/contactSupport').set(auth(token))
      .send({ contactSupport: { phoneNumbers: ['+1 242 555 0100'], emailAddresses: [] } })
      .expect((r) => expect(r.status).toBe(200));

    const log = await AuditLog.findOne({ 'entity.type': 'platform_config' });
    expect(log.changedFields).toEqual(expect.arrayContaining(['contactSupport.phoneNumbers', 'contactSupport.isConfigured']));
    expect(log.after['contactSupport.isConfigured']).toBe(true);
    expect(log.before['contactSupport.isConfigured']).toBe(false);
  });
});
