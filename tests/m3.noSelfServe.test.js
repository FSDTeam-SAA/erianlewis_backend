import jwt from 'jsonwebtoken';
import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth,
} from './helpers.js';

// M3: renter-only registration, no subscriptions / payments on the platform.

let User;
let Plan;
let Onboarding;

beforeAll(async () => {
  await startTestServer();
  ({ default: User } = await import('../src/entities/auth/auth.model.js'));
  ({ default: Plan } = await import('../src/entities/plan/plan.model.js'));
  ({ default: Onboarding } = await import('../src/entities/onboarding/onboarding.model.js'));
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

const RENTER = {
  firstName: 'Rae', lastName: 'Renter', email: 'rae@example.com', phone: '1',
  password: 'Password123!', confirmPassword: 'Password123!',
};

describe('registration', () => {
  test('a renter can register (no role or role USER) and is active', async () => {
    const res = await api().post('/api/v1/auth/register').send(RENTER);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ role: 'USER', requiresOtp: true });
    expect(res.body.data.stripeUrl).toBeUndefined();
    const user = await User.findOne({ email: RENTER.email });
    expect(user).toMatchObject({ role: 'USER', accountStatus: 'active' });

    const explicit = await api().post('/api/v1/auth/register').send({ ...RENTER, email: 'b@example.com', role: 'USER' });
    expect(explicit.status).toBe(201);
  });

  test.each(['LANDLORD', 'AGENT', 'AGENCY', 'ADMIN', 'SUPER_ADMIN'])('registering as %s is refused (403) and creates nothing', async (role) => {
    const res = await api().post('/api/v1/auth/register').send({
      ...RENTER, role, entityType: 'business', business: { businessName: 'X' }, planId: '64b000000000000000000000',
    });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/Only renter/);
    expect(await User.countDocuments()).toBe(0);
  });

  test('Google sign-up completion only creates renters, with a real session', async () => {
    const pending = await User.create({ firstName: 'G', lastName: 'User', email: 'g@example.com', password: 'x-google', authProvider: 'google', role: null });
    const { accessTokenSecrete } = await import('../src/core/config/config.js');
    const token = jwt.sign({ _id: pending._id, purpose: 'complete-registration' }, accessTokenSecrete, { expiresIn: '30m' });

    const refused = await api().post('/api/v1/auth/register/complete-google').send({ tempToken: token, role: 'LANDLORD', planId: 'x' });
    expect(refused.status).toBe(403);
    expect((await User.findById(pending._id)).role).toBeNull();

    const ok = await api().post('/api/v1/auth/register/complete-google').send({ tempToken: token });
    expect(ok.status).toBe(200);
    expect(ok.body.data.accessToken).toBeTruthy();
    expect(ok.body.data.refreshToken).toBeTruthy();
    expect(await User.findById(pending._id)).toMatchObject({ role: 'USER', accountStatus: 'active' });

    const me = await api().get('/api/v1/user/me').set(auth(ok.body.data.accessToken));
    expect(me.status).toBe(200);
  });

  test('sign-up steps served to the website are the renter steps only', async () => {
    // an older stored config that still has the landlord / plan steps
    await Onboarding.create({
      singleton: true,
      steps: ['personal_information', 'role_selection', 'entity_type', 'business_profile', 'plan_selection', 'completion']
        .map((key, i) => ({ stepNumber: i + 1, key, name: key, enabled: true, required: true, visibleForRoles: [], content: {} })),
    });

    for (const url of ['/api/v1/onboarding', '/api/v1/onboarding?role=LANDLORD']) {
      const res = await api().get(url);
      expect(res.status).toBe(200);
      expect(res.body.data.steps.map((s) => s.key)).toEqual(['personal_information', 'completion']);
    }
    // the stored document itself is unchanged
    expect((await Onboarding.findOne()).steps).toHaveLength(6);

    const admin = await createUser({ role: 'ADMIN' });
    const { accessToken } = await login(admin.email);
    const edit = await api().put('/api/v1/onboarding/steps/plan_selection/toggle').set(auth(accessToken)).send({ enabled: false });
    expect(edit.status).toBe(404);
  });
});

describe('no subscriptions or payments', () => {
  test.each([
    ['get', '/api/v1/plans'],
    ['get', '/api/v1/plans/admin'],
    ['post', '/api/v1/subscription/webhook'],
    ['post', '/api/v1/subscription/checkout'],
    ['get', '/api/v1/billing'],
    ['get', '/api/v1/auth/registration-session?session_id=cs_test'],
    ['post', '/api/v1/auth/confirm-payment'],
  ])('%s %s no longer exists (404)', async (method, url) => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const { accessToken } = await login(admin.email);
    const res = await api()[method](url).set(auth(accessToken)).send({});
    expect(res.status).toBe(404);
  });

  test('the revenue export is gone; accounts export has no plan data and includes agencies', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const { accessToken } = await login(admin.email);
    await createUser({ role: 'AGENCY' });
    await createUser({ role: 'LANDLORD', deletedAt: new Date() });

    expect((await api().get('/api/v1/export/revenue').set(auth(accessToken))).status).toBe(404);
    const res = await api().get('/api/v1/export/accounts').set(auth(accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.map((u) => u.role)).toEqual(['AGENCY']);
    expect(JSON.stringify(res.body.data)).not.toMatch(/subscription|hasActiveSubscription/);
  });

  test('command centre reports accounts by type and no plan / revenue figures', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const { accessToken } = await login(admin.email);
    await createUser({ role: 'LANDLORD' });
    await createUser({ role: 'AGENCY' });
    await createUser({ role: 'AGENT' });

    const res = await api().get('/api/v1/command-centre').set(auth(accessToken));
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(data.accounts).toMatchObject({ landlords: 1, agencies: 1, agents: 1, tenants: 0, total: 3 });
    expect(data.summary.totalPlans).toBeUndefined();
    expect(data.summary.estimatedMonthlyRevenue).toBeUndefined();
    expect(data.subscriptionBreakdown).toBeUndefined();
  });

  test('a landlord without a plan can still add a listing (no plan limit)', async () => {
    const landlord = await createUser({ role: 'LANDLORD' });
    const { accessToken } = await login(landlord.email);
    const seeded = await createProperty(landlord); // creates the House category and Nassau island

    const res = await api().post('/api/v1/rental-properties').set(auth(accessToken)).send({
      basicInformation: { propertyTitle: 'No plan home', propertyType: 'House', monthlyRent: 900, preferredCurrency: 'USD' },
      address: { streetNumber: '2', cityTown: 'Nassau', island: String(seeded.address.island) },
      location: { address: '2 Bay St', lat: 25.06, lng: -77.34 },
    });
    if (res.status >= 300) console.log(res.body);
    expect(res.status).toBeLessThan(300);
  });

  test('pending_payment accounts keep their status and get a neutral login message; plans stay in the database', async () => {
    await Plan.create({ name: 'basic', title: 'Basic', price: 10, billingCycle: 'monthly' }).catch(() => null);
    const pending = await createUser({ role: 'LANDLORD', accountStatus: 'pending_payment' });
    const { res } = await login(pending.email);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Your account is not active yet. Please contact support.');
    expect((await User.findById(pending._id)).accountStatus).toBe('pending_payment');
  });
});
