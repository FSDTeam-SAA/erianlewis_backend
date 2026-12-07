import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth,
} from './helpers.js';

let User;
let AuditLog;
let Island;
let migration;

beforeAll(async () => {
  await startTestServer();
  ({ default: User } = await import('../src/entities/auth/auth.model.js'));
  ({ default: AuditLog } = await import('../src/entities/auditLog/auditLog.model.js'));
  ({ default: Island } = await import('../src/entities/island/island.model.js'));
  migration = await import('../migrations/20261207000003-owner-profile-fields.js');
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

const session = async (role) => {
  const user = await createUser({ role, firstName: 'Sam', lastName: role });
  const { accessToken } = await login(user.email);
  return { user, token: accessToken };
};

const AGENCY = {
  role: 'AGENCY', agencyName: 'Sunset Realty & Co.', firstName: 'Ava', lastName: 'Knowles',
  email: 'hello@sunset.test', websiteUrl: 'sunset-realty.test', badge: 'Top agency', pricingTier: 'premium',
  bio: 'Homes on every island.', logo: 'https://img.test/sunset.png',
};

const createProfile = (token, body) => api().post('/api/v1/owner-profiles').set(auth(token)).send(body);

describe('access', () => {
  test('owner profile admin API needs an admin', async () => {
    const { token: landlordToken } = await session('LANDLORD');
    const { token: renterToken } = await session('USER');
    expect((await api().get('/api/v1/owner-profiles')).status).toBe(401);
    expect((await api().get('/api/v1/owner-profiles').set(auth(landlordToken))).status).toBe(403);
    expect((await createProfile(renterToken, AGENCY)).status).toBe(403);
    expect(await User.countDocuments({ email: AGENCY.email })).toBe(0);
  });

  test('ADMIN and SUPER_ADMIN can both manage profiles', async () => {
    for (const role of ['ADMIN', 'SUPER_ADMIN']) {
      const { token } = await session(role);
      const res = await api().get('/api/v1/owner-profiles/options').set(auth(token));
      expect(res.status).toBe(200);
      expect(res.body.data.pricingTiers.map((t) => t.value)).toEqual(['basic', 'standard', 'premium']);
      expect(res.body.data.roles).toEqual(['LANDLORD', 'AGENCY', 'AGENT']);
    }
  });
});

describe('create / edit / delete', () => {
  test('admin creates a profile-only agency with a slug; it cannot log in; activity is logged', async () => {
    const { user: admin, token } = await session('ADMIN');
    const island = await Island.create({ name: 'Exuma' });
    const res = await createProfile(token, { ...AGENCY, islands: [String(island._id)] });
    expect(res.status).toBe(201);
    const p = res.body.data;
    expect(p).toMatchObject({
      role: 'AGENCY', displayName: 'Sunset Realty & Co.', slug: 'sunset-realty-and-co', badge: 'Top agency',
      pricingTier: 'premium', websiteUrl: 'https://sunset-realty.test/', loginEnabled: false, accountStatus: 'active',
      listingCount: 0, agentCount: 0,
    });
    expect(p.islands).toEqual([{ _id: String(island._id), name: 'Exuma' }]);
    expect(p.password).toBeUndefined();

    // profile-only: no login, no password reset
    const loginRes = await api().post('/api/v1/auth/login').send({ email: AGENCY.email, password: 'anything123' });
    expect(loginRes.status).toBeGreaterThanOrEqual(400);
    expect(loginRes.body.data?.accessToken).toBeFalsy();

    const log = await AuditLog.findOne({ 'entity.id': p._id, action: 'create' });
    expect(log.entity.type).toBe('agency');
    expect(String(log.actor.userId)).toBe(String(admin._id));
    expect(log.after.password).toBe('[redacted]');
  });

  test('validation: agency name, email, tier, website, slug, duplicates', async () => {
    const { token } = await session('ADMIN');
    expect((await createProfile(token, { ...AGENCY, agencyName: '' })).body.message).toBe('Agency name is required');
    expect((await createProfile(token, { ...AGENCY, email: 'nope' })).status).toBe(400);
    expect((await createProfile(token, { ...AGENCY, role: 'ADMIN' })).status).toBe(400);
    expect((await createProfile(token, { ...AGENCY, role: 'USER' })).status).toBe(400);
    expect((await createProfile(token, { ...AGENCY, pricingTier: 'gold' })).status).toBe(400);
    expect((await createProfile(token, { ...AGENCY, websiteUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await createProfile(token, { ...AGENCY, logo: 'javascript:alert(1)' })).status).toBe(400);
    expect((await createProfile(token, { ...AGENCY, slug: 'Bad Slug!' })).status).toBe(400);
    expect(await User.countDocuments({ email: AGENCY.email })).toBe(0);

    expect((await createProfile(token, AGENCY)).status).toBe(201);
    expect((await createProfile(token, { ...AGENCY, email: 'HELLO@sunset.test' })).status).toBe(409);
    expect((await createProfile(token, { ...AGENCY, email: 'other@sunset.test', slug: 'sunset-realty-and-co' })).status).toBe(409);
    // same name, no slug given: gets the next free address
    const second = await createProfile(token, { ...AGENCY, email: 'two@sunset.test' });
    expect(second.body.data.slug).toBe('sunset-realty-and-co-2');
  });

  test('landlords get no slug; agents can be linked to an agency', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createProfile(token, { role: 'LANDLORD', firstName: 'Lee', lastName: 'Major', email: 'lee@test.test' });
    expect(landlord.status).toBe(201);
    expect(landlord.body.data.slug).toBeNull();

    const agency = (await createProfile(token, AGENCY)).body.data;
    const agent = await createProfile(token, {
      role: 'AGENT', firstName: 'Jane', lastName: 'Doe', email: 'jane@test.test', agencyId: agency._id,
    });
    expect(agent.status).toBe(201);
    expect(agent.body.data.slug).toBe('jane-doe');
    expect(agent.body.data.agency).toMatchObject({ _id: agency._id, name: 'Sunset Realty & Co.', slug: 'sunset-realty-and-co' });

    // linking to something that is not an agency is refused
    expect((await createProfile(token, {
      role: 'AGENT', firstName: 'Bo', lastName: 'Lee', email: 'bo@test.test', agencyId: landlord.body.data._id,
    })).body.message).toBe('Agency not found');
    // a landlord cannot be linked
    expect((await api().put(`/api/v1/owner-profiles/${landlord.body.data._id}`).set(auth(token))
      .send({ agencyId: agency._id })).status).toBe(400);

    const list = await api().get('/api/v1/owner-profiles?role=AGENCY').set(auth(token));
    expect(list.body.data.profiles).toHaveLength(1);
    expect(list.body.data.profiles[0].agentCount).toBe(1);
    const agents = await api().get(`/api/v1/owner-profiles?agencyId=${agency._id}`).set(auth(token));
    expect(agents.body.data.profiles.map((p) => p.email)).toEqual(['jane@test.test']);
  });

  test('edit fields, change type, field-level activity log', async () => {
    const { token } = await session('ADMIN');
    const agent = (await createProfile(token, { role: 'AGENT', firstName: 'Jane', lastName: 'Doe', email: 'jane@test.test' })).body.data;

    const res = await api().put(`/api/v1/owner-profiles/${agent._id}`).set(auth(token))
      .send({ badge: 'Rising star', pricingTier: 'standard', websiteUrl: 'https://jane.test', slug: 'jane' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ badge: 'Rising star', pricingTier: 'standard', slug: 'jane', websiteUrl: 'https://jane.test/' });

    const log = await AuditLog.findOne({ 'entity.id': agent._id, action: 'update' });
    expect(log.changedFields.sort()).toEqual(['badge', 'pricingTier', 'slug', 'websiteUrl']);
    expect(log.before.badge).toBe('');
    expect(log.after.badge).toBe('Rising star');

    // business agent -> agency needs an agency name
    expect((await api().put(`/api/v1/owner-profiles/${agent._id}`).set(auth(token)).send({ role: 'AGENCY' })).status).toBe(400);
    const changed = await api().put(`/api/v1/owner-profiles/${agent._id}`).set(auth(token))
      .send({ role: 'AGENCY', agencyName: 'Doe Homes' });
    expect(changed.status).toBe(200);
    expect(changed.body.data).toMatchObject({ role: 'AGENCY', displayName: 'Doe Homes', slug: 'jane' });
  });

  test('delete is a soft delete, refused while listings or agents remain', async () => {
    const { token } = await session('ADMIN');
    const agency = (await createProfile(token, AGENCY)).body.data;
    const agent = (await createProfile(token, {
      role: 'AGENT', firstName: 'Jane', lastName: 'Doe', email: 'jane@test.test', agencyId: agency._id,
    })).body.data;

    const agencyDoc = await User.findById(agency._id);
    const listing = await createProperty(agencyDoc);

    let res = await api().delete(`/api/v1/owner-profiles/${agency._id}`).set(auth(token));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/1 listing/);

    const { default: RentalProperty } = await import('../src/entities/rentalProperty/rentalProperty.model.js');
    await RentalProperty.deleteOne({ _id: listing._id });
    res = await api().delete(`/api/v1/owner-profiles/${agency._id}`).set(auth(token));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/linked agent/);

    await api().put(`/api/v1/owner-profiles/${agent._id}`).set(auth(token)).send({ agencyId: null }).expect(200);
    res = await api().delete(`/api/v1/owner-profiles/${agency._id}`).set(auth(token));
    expect(res.status).toBe(200);

    const stored = await User.findById(agency._id);
    expect(stored.deletedAt).toBeInstanceOf(Date);
    expect((await api().get(`/api/v1/owner-profiles/${agency._id}`).set(auth(token))).status).toBe(404);
    expect((await api().get('/api/v1/profiles/sunset-realty-and-co')).status).toBe(404);
    const log = await AuditLog.findOne({ 'entity.id': agency._id, action: 'delete' });
    expect(log).toBeTruthy();
  });

  test('DELETE /user/:id soft deletes owner accounts and keeps removing renters', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    const renter = await createUser({ role: 'USER' });
    await createProperty(landlord);

    expect((await api().delete(`/api/v1/user/${landlord._id}`).set(auth(token))).status).toBe(409);
    const { default: RentalProperty } = await import('../src/entities/rentalProperty/rentalProperty.model.js');
    await RentalProperty.deleteMany({ createdBy: landlord._id });
    expect((await api().delete(`/api/v1/user/${landlord._id}`).set(auth(token))).status).toBe(200);
    expect((await User.findById(landlord._id)).deletedAt).toBeInstanceOf(Date);

    expect((await api().delete(`/api/v1/user/${renter._id}`).set(auth(token))).status).toBe(200);
    expect(await User.findById(renter._id)).toBeNull();
  });
});

describe('public profiles and the listing owner filter', () => {
  const setup = async () => {
    const { token } = await session('ADMIN');
    const agency = (await createProfile(token, AGENCY)).body.data;
    const agent = (await createProfile(token, {
      role: 'AGENT', firstName: 'Jane', lastName: 'Doe', email: 'jane@test.test', agencyId: agency._id, badge: 'Rising star',
    })).body.data;
    const loneAgent = (await createProfile(token, { role: 'AGENT', firstName: 'Solo', lastName: 'Smith', email: 'solo@test.test' })).body.data;
    const landlord = await createUser({ role: 'LANDLORD', firstName: 'Lee' });

    const [agencyDoc, agentDoc, loneDoc] = await Promise.all([agency, agent, loneAgent].map((p) => User.findById(p._id)));
    const own = await createProperty(agencyDoc);
    const byAgent = await createProperty(agentDoc);
    await createProperty(agentDoc, { status: 'disabled' });
    const byLone = await createProperty(loneDoc);
    const byLandlord = await createProperty(landlord);
    return { token, agency, agent, loneAgent, landlord, own, byAgent, byLone, byLandlord };
  };

  test('GET /profiles lists agencies and agents without private fields', async () => {
    await setup();
    const res = await api().get('/api/v1/profiles?role=AGENCY');
    expect(res.status).toBe(200);
    expect(res.body.data.profiles).toHaveLength(1);
    const [agency] = res.body.data.profiles;
    expect(agency).toMatchObject({ name: 'Sunset Realty & Co.', slug: 'sunset-realty-and-co', listingCount: 2, badge: 'Top agency' });
    for (const field of ['email', 'phone', 'pricingTier', 'password', 'sessions', 'firstName']) expect(agency[field]).toBeUndefined();

    const all = await api().get('/api/v1/profiles');
    expect(all.body.data.profiles.map((p) => p.slug).sort()).toEqual(['jane-doe', 'solo-smith', 'sunset-realty-and-co']);
  });

  test('GET /profiles/:slug shows the agency with its agents, and an agent with its agency', async () => {
    await setup();
    const agency = await api().get('/api/v1/profiles/sunset-realty-and-co');
    expect(agency.status).toBe(200);
    expect(agency.body.data.websiteUrl).toBe('https://sunset-realty.test/');
    expect(agency.body.data.agents.map((a) => a.slug)).toEqual(['jane-doe']);
    expect(agency.body.data.agents[0].listingCount).toBe(1);

    const agent = await api().get('/api/v1/profiles/jane-doe');
    expect(agent.body.data.agency).toMatchObject({ name: 'Sunset Realty & Co.', slug: 'sunset-realty-and-co' });
    expect((await api().get('/api/v1/profiles/no-such-profile')).status).toBe(404);
    expect((await api().get('/api/v1/profiles/$where')).status).toBe(404);
  });

  test('suspended profiles are hidden from the public', async () => {
    const { agent } = await setup();
    await User.updateOne({ _id: agent._id }, { accountStatus: 'suspended' });
    expect((await api().get('/api/v1/profiles/jane-doe')).status).toBe(404);
  });

  test('?owner= filters listings by agency (with its agents), agent, landlord id', async () => {
    const { own, byAgent, byLone, byLandlord, landlord } = await setup();
    const ids = (res) => res.body.data.properties.map((p) => p._id).sort();

    const agencyRes = await api().get('/api/v1/rental-properties?owner=sunset-realty-and-co');
    expect(ids(agencyRes)).toEqual([String(own._id), String(byAgent._id)].sort());

    expect(ids(await api().get('/api/v1/rental-properties?owner=jane-doe'))).toEqual([String(byAgent._id)]);
    expect(ids(await api().get('/api/v1/rental-properties?owner=solo-smith'))).toEqual([String(byLone._id)]);
    expect(ids(await api().get(`/api/v1/rental-properties?owner=${landlord._id}`))).toEqual([String(byLandlord._id)]);
    expect(ids(await api().get('/api/v1/rental-properties?owner=unknown'))).toEqual([]);
    expect((await api().get('/api/v1/rental-properties')).body.data.properties).toHaveLength(4);

    const pins = await api().get('/api/v1/rental-properties/map-pins?owner=sunset-realty-and-co');
    expect(pins.body.data.pins).toHaveLength(2);
  });

  test('listing responses carry a minimal owner object', async () => {
    const { byAgent, byLandlord } = await setup();
    const res = await api().get('/api/v1/rental-properties?owner=jane-doe');
    expect(res.body.data.properties[0].owner).toEqual({
      _id: expect.any(String), role: 'AGENT', name: 'Jane Doe', slug: 'jane-doe', badge: 'Rising star', logo: '',
      agency: { _id: expect.any(String), name: 'Sunset Realty & Co.', slug: 'sunset-realty-and-co' },
    });

    const detail = await api().get(`/api/v1/rental-properties/${byAgent._id}`);
    expect(detail.body.data.owner.slug).toBe('jane-doe');
    expect(detail.body.data.owner.agency.slug).toBe('sunset-realty-and-co');

    const landlordDetail = await api().get(`/api/v1/rental-properties/${byLandlord._id}`);
    expect(landlordDetail.body.data.owner).toMatchObject({ role: 'LANDLORD', slug: null, agency: null });
  });

  test('an agency account sees only its own listings in its dashboard list', async () => {
    const agencyUser = await createUser({ role: 'AGENCY' });
    const other = await createUser({ role: 'LANDLORD' });
    const mine = await createProperty(agencyUser);
    await createProperty(other);
    const { accessToken } = await login(agencyUser.email);
    const res = await api().get('/api/v1/rental-properties').set(auth(accessToken));
    expect(res.body.data.properties.map((p) => p._id)).toEqual([String(mine._id)]);
  });
});

describe('accounts table', () => {
  test('GET /user/all-accounts includes each account listing count and AGENCY filter', async () => {
    const { token } = await session('ADMIN');
    const agency = await createUser({ role: 'AGENCY' });
    await createProperty(agency);
    await createProperty(agency);
    const res = await api().get('/api/v1/user/all-accounts?role=AGENCY').set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.data.accounts).toHaveLength(1);
    expect(res.body.data.accounts[0].listingCount).toBe(2);
    expect(res.body.data.accounts[0].password).toBeUndefined();
  });
});

describe('migration 20261207000003-owner-profile-fields', () => {
  test('sets loginEnabled and slugs once, without touching other data; down undoes only that', async () => {
    const users = User.collection;
    const now = new Date();
    await users.insertMany([
      { firstName: 'Old', lastName: 'Landlord', email: 'l@x.test', password: 'x', role: 'LANDLORD', createdAt: now },
      { firstName: 'Biz', lastName: 'Agent', email: 'a@x.test', password: 'x', role: 'AGENT', entityType: 'business', business: { businessName: 'Island Homes' }, createdAt: now },
      { firstName: 'Kim', lastName: 'Lee', email: 'k@x.test', password: 'x', role: 'AGENT', loginEnabled: true, createdAt: now },
      { firstName: 'Has', lastName: 'Slug', email: 's@x.test', password: 'x', role: 'AGENCY', slug: 'kept', createdAt: now },
      { firstName: 'Ren', lastName: 'Ter', email: 'r@x.test', password: 'x', role: 'USER', createdAt: now },
    ]);
    const db = users.conn.db;

    await migration.up(db);
    const get = (email) => users.findOne({ email });
    expect((await get('l@x.test')).loginEnabled).toBe(true);
    expect((await get('l@x.test')).slug).toBeUndefined();
    expect((await get('a@x.test')).slug).toBe('island-homes');
    expect((await get('k@x.test')).slug).toBe('kim-lee');
    expect((await get('s@x.test')).slug).toBe('kept');
    expect((await get('r@x.test')).loginEnabled).toBeUndefined();

    await migration.up(db); // second run changes nothing
    expect(await users.countDocuments({ slug: { $exists: true } })).toBe(3);

    await migration.down(db);
    expect((await get('l@x.test')).loginEnabled).toBeUndefined();
    expect((await get('k@x.test')).loginEnabled).toBe(true); // was already there
    expect((await get('a@x.test')).slug).toBeUndefined();
    expect((await get('s@x.test')).slug).toBe('kept');
    expect(await users.countDocuments()).toBe(5);
  });
});
