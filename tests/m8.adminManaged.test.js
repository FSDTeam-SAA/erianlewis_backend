// M8 — client decisions of Dec 8:
// 1. Landlords, agencies and agents never sign in (every method).
// 2. No pricing tier anywhere.
// 3. Viewing requests and inquiries go to the Alora team only; owners are never notified.
import { jest } from '@jest/globals';
import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth, PASSWORD,
} from './helpers.js';

const ADMIN_INBOX = 'team@alora.test';
process.env.ADMIN_NOTIFICATION_EMAIL = ADMIN_INBOX;

// Every email the app tries to send is recorded instead.
const sentEmails = [];
jest.unstable_mockModule('../src/lib/sendEmail.js', () => ({
  default: async (mail) => {
    sentEmails.push(mail);
    return { success: true };
  },
}));

let User;
let AuditLog;
let Appointment;
let Inquiry;
let googleCallback;
let endOwnerSessions;

beforeAll(async () => {
  await startTestServer();
  ({ default: User } = await import('../src/entities/auth/auth.model.js'));
  ({ default: AuditLog } = await import('../src/entities/auditLog/auditLog.model.js'));
  ({ default: Appointment } = await import('../src/entities/appointment/appointment.model.js'));
  ({ default: Inquiry } = await import('../src/entities/inquiry/inquiry.model.js'));
  ({ googleCallback } = await import('../src/entities/auth/auth.controller.js'));
  endOwnerSessions = await import('../migrations/20261209000005-end-owner-sessions.js');
});
afterAll(stopTestServer);
beforeEach(async () => {
  await clearDatabase();
  sentEmails.length = 0;
});

const OWNER_ROLES = ['LANDLORD', 'AGENCY', 'AGENT'];
const OWNER_MESSAGE = /cannot sign in/;

const session = async (role, overrides = {}) => {
  const user = await createUser({ role, ...overrides });
  const { accessToken, refreshToken, res } = await login(user.email);
  expect(res.status).toBe(200);
  return { user, token: accessToken, refreshToken };
};

// Emails go out without being awaited; give them a moment.
const flushEmails = () => new Promise((resolve) => setTimeout(resolve, 50));
const recipients = () => sentEmails.map((m) => m.to);

const inDays = (n) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};


describe('owner login is refused', () => {
  test.each(OWNER_ROLES)('%s: email / password login', async (role) => {
    const owner = await createUser({ role });
    const { res, accessToken } = await login(owner.email);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(OWNER_MESSAGE);
    expect(accessToken).toBeUndefined();
    // the same answer with a wrong password: no password check for owners
    expect((await login(owner.email, 'wrong-password')).res.status).toBe(403);
    expect((await User.findById(owner._id).select('+sessions')).sessions).toHaveLength(0);
  });

  test.each(OWNER_ROLES)('%s: Google sign-in redirects back with ownerLogin=disabled', async (role) => {
    const owner = await createUser({ role, authProvider: 'google' });
    let target = null;
    const res = { redirect: (url) => { target = url; } };
    await googleCallback({ user: { user: owner, isNew: false } }, res, (err) => { throw err; });
    expect(new URL(target).pathname).toBe('/sign-in');
    expect(new URL(target).searchParams.get('ownerLogin')).toBe('disabled');
    expect(target).not.toMatch(/token=/);
    expect((await User.findById(owner._id).select('+sessions')).sessions).toHaveLength(0);
  });

  test.each(OWNER_ROLES)('%s: earlier access and refresh tokens stop working', async (role) => {
    // A session opened while the account was still a renter, then the account became an owner.
    const { user, token, refreshToken } = await session('USER');
    await User.updateOne({ _id: user._id }, { $set: { role } });

    const me = await api().get('/api/v1/user/me').set(auth(token));
    expect(me.status).toBe(403);
    expect(me.body.message).toMatch(OWNER_MESSAGE);

    const refreshed = await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken });
    expect(refreshed.status).toBe(403);
    expect(refreshed.body.data).toBeNull();

    // owner-only endpoints are unreachable
    expect((await api().get('/api/v1/appointments/my').set(auth(token))).status).toBe(403);
    expect((await api().get('/api/v1/appointments/availability').set(auth(token))).status).toBe(403);
    expect((await api().get('/api/v1/inquiries').set(auth(token))).status).toBe(403);
    expect((await api().post('/api/v1/rental-properties').set(auth(token)).send({})).status).toBe(403);

    // optional-auth pages treat the old token as a guest
    expect((await api().get('/api/v1/rental-properties').set(auth(token))).status).toBe(200);
  });

  test.each(OWNER_ROLES)('%s: password reset and code sign-in are refused', async (role) => {
    const owner = await createUser({ role, otp: '123456', otpExpires: new Date(Date.now() + 60_000) });
    const forgot = await api().post('/api/v1/auth/forget-password').send({ email: owner.email });
    expect(forgot.status).toBe(403);
    expect(forgot.body.message).toMatch(OWNER_MESSAGE);

    const verify = await api().post('/api/v1/auth/verify-code').send({ email: owner.email, otp: '123456' });
    expect(verify.status).toBe(403);
    expect(verify.body.data).toBeNull();

    const reset = await api().post('/api/v1/auth/reset-password').send({ email: owner.email, newPassword: 'New-pass-123' });
    expect(reset.status).toBe(403);
    expect(sentEmails).toHaveLength(0);
  });

  test('renters and admins still sign in, refresh and use the API', async () => {
    for (const role of ['USER', 'ADMIN', 'SUPER_ADMIN']) {
      const { token, refreshToken } = await session(role);
      expect((await api().get('/api/v1/user/me').set(auth(token))).status).toBe(200);
      const refreshed = await api().post('/api/v1/auth/refresh-access-token').send({ refreshToken });
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data.accessToken).toBeTruthy();
    }
  });

  test('the website renter registration is unchanged', async () => {
    const res = await api().post('/api/v1/auth/register').send({
      firstName: 'Ria', lastName: 'Lee', email: 'ria@example.com', password: PASSWORD, confirmPassword: PASSWORD,
    });
    expect(res.status).toBeLessThan(300);
    expect(res.body.data.role).toBe('USER');
  });
});


describe('migration 20261209000005-end-owner-sessions', () => {
  test('clears owner sessions only, keeps everything else, records ids and counts', async () => {
    const landlord = await createUser({ role: 'LANDLORD' });
    const agency = await createUser({ role: 'AGENCY', loginEnabled: true });
    const { user: renter } = await session('USER');
    await User.updateOne({ _id: landlord._id }, {
      $set: { refreshToken: 'legacy-token', sessions: [{ tokenHash: 'a' }, { tokenHash: 'b' }] },
    });
    await User.updateOne({ _id: agency._id }, { $set: { sessions: [{ tokenHash: 'c' }] } });
    const db = User.db.db;

    await endOwnerSessions.up(db);
    await endOwnerSessions.up(db); // safe to run again

    const raw = (id) => db.collection('users').findOne({ _id: id });
    expect((await raw(landlord._id)).sessions).toEqual([]);
    expect((await raw(landlord._id)).refreshToken).toBe('');
    expect((await raw(agency._id)).sessions).toEqual([]);
    expect((await raw(agency._id)).loginEnabled).toBe(true); // stored value untouched
    expect((await raw(agency._id)).password).toBeTruthy();
    expect((await raw(renter._id)).sessions).toHaveLength(1);

    const track = await db.collection('migration_end_owner_sessions').find().sort({ sessionsEnded: -1 }).toArray();
    expect(track.map((t) => [t.role, t.sessionsEnded, t.hadLegacyToken])).toEqual([['LANDLORD', 2, true], ['AGENCY', 1, false]]);
    expect(JSON.stringify(track)).not.toMatch(/legacy-token/);

    await expect(endOwnerSessions.down(db)).resolves.toBeUndefined();
  });
});


describe('no pricing tier', () => {
  test('owner profiles, public profiles and listings never return a tier', async () => {
    const { token } = await session('ADMIN');
    const agency = await createUser({
      role: 'AGENCY', slug: 'old-tier-agency', business: { businessName: 'Old Tier Agency' }, entityType: 'business',
    });
    // a value stored before M8 stays in the database
    await User.collection.updateOne({ _id: agency._id }, { $set: { pricingTier: 'premium' } });
    await createProperty(agency);

    const options = await api().get('/api/v1/owner-profiles/options').set(auth(token));
    const list = await api().get('/api/v1/owner-profiles?pricingTier=premium').set(auth(token));
    const one = await api().get(`/api/v1/owner-profiles/${agency._id}`).set(auth(token));
    const pub = await api().get('/api/v1/profiles/old-tier-agency');
    const listings = await api().get('/api/v1/rental-properties');
    const accounts = await api().get('/api/v1/user/all-accounts').set(auth(token));

    for (const res of [options, list, one, pub, listings, accounts]) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/pricingTier|premium/i);
    }
    // the old filter is ignored rather than matching on the hidden field
    expect(list.body.data.profiles).toHaveLength(1);

    const updated = await api().put(`/api/v1/owner-profiles/${agency._id}`).set(auth(token)).send({ pricingTier: 'basic', badge: 'Verified' });
    expect(updated.status).toBe(200);
    const stored = await User.collection.findOne({ _id: agency._id });
    expect(stored.pricingTier).toBe('premium'); // kept, never written
    expect(stored.badge).toBe('Verified');
  });
});


describe('viewing requests', () => {
  const request = (token, body) => api().post('/api/v1/appointments/request').set(auth(token)).send(body);

  test('a logged-in renter requests a viewing; only the admin team is told', async () => {
    const owner = await createUser({ role: 'AGENT', email: 'owner@agency.test' });
    const listing = await createProperty(owner);
    const { user: renter, token } = await session('USER', { phone: '+1 242 555 0101' });

    const res = await request(token, { propertyId: String(listing._id), date: inDays(3), timeWindow: 'morning', message: 'Can I bring <b>my dog</b>?' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'new', timeWindow: 'morning', date: expect.stringContaining(inDays(3)) });

    const stored = await Appointment.findById(res.body.data._id).lean();
    expect(stored).toMatchObject({ customerName: `${renter.firstName} ${renter.lastName}`, email: renter.email, phone: '+1 242 555 0101', status: 'new' });
    expect(String(stored.owner)).toBe(String(owner._id)); // kept for reference only

    await flushEmails();
    expect(recipients().sort()).toEqual([ADMIN_INBOX, renter.email].sort());
    expect(recipients()).not.toContain(owner.email);
    const adminMail = sentEmails.find((m) => m.to === ADMIN_INBOX);
    expect(adminMail.html).toContain('&lt;b&gt;my dog&lt;/b&gt;'); // renter text is escaped
    expect(sentEmails.find((m) => m.to === renter.email).html).toMatch(/Our team will contact you/);

    // a second open request for the same listing is refused
    const again = await request(token, { propertyId: String(listing._id), date: inDays(4), timeWindow: 'evening' });
    expect(again.status).toBe(409);
  });

  test('guests, owners and admins cannot request; bad input is refused', async () => {
    const listing = await createProperty(await createUser({ role: 'LANDLORD' }));
    const body = { propertyId: String(listing._id), date: inDays(2), timeWindow: 'afternoon' };
    expect((await api().post('/api/v1/appointments/request').send(body)).status).toBe(401);
    const { token: adminToken } = await session('ADMIN');
    expect((await request(adminToken, body)).status).toBe(403);

    const { token } = await session('USER');
    expect((await request(token, { ...body, date: inDays(-3) })).status).toBe(400);
    expect((await request(token, { ...body, date: '2026-02-30' })).status).toBe(400);
    expect((await request(token, { ...body, date: inDays(400) })).status).toBe(400);
    expect((await request(token, { ...body, timeWindow: '09:00' })).status).toBe(400);
    expect((await request(token, { ...body, message: 'x'.repeat(1001) })).status).toBe(400);
    expect((await request(token, { ...body, propertyId: 'nope' })).status).toBe(400);
    await listing.updateOne({ status: 'disabled' });
    expect((await request(token, body)).status).toBe(404);
    expect(await Appointment.countDocuments()).toBe(0);
  });

  test('browsers may send PATCH (admin status changes) across origins', async () => {
    const res = await api().options('/api/v1/appointments/admin/x')
      .set('Origin', 'http://localhost:3012').set('Access-Control-Request-Method', 'PATCH');
    expect(res.status).toBeLessThan(300);
    expect(res.headers['access-control-allow-methods']).toMatch(/PATCH/);
  });

  test('slot booking is retired', async () => {
    expect((await api().post('/api/v1/appointments/book').send({})).status).toBe(410);
    expect((await api().get('/api/v1/appointments/available-slots?propertyId=x&date=2026-12-20')).status).toBe(410);
    const options = await api().get('/api/v1/appointments/request/options');
    expect(options.body.data.timeWindows.map((w) => w.value)).toEqual(['morning', 'afternoon', 'evening']);
  });

  test('admins see every request (old bookings included); renters do not', async () => {
    const owner = await createUser({ role: 'LANDLORD' });
    const listing = await createProperty(owner);
    await listing.updateOne({ 'basicInformation.propertyTitle': 'Palm Villa' });
    const { token: renterToken } = await session('USER');
    await request(renterToken, { propertyId: String(listing._id), date: inDays(5), timeWindow: 'evening' });
    // an old slot booking made before M8
    await Appointment.create({
      property: listing._id, owner: owner._id, customerName: 'Old Booker', email: 'old@example.com', phone: '1',
      date: new Date(`${inDays(1)}T09:00:00Z`), time: '09:00', status: 'confirmed',
    });

    expect((await api().get('/api/v1/appointments/admin').set(auth(renterToken))).status).toBe(403);
    expect((await api().get('/api/v1/appointments/admin')).status).toBe(401);

    const { token } = await session('ADMIN');
    const all = await api().get('/api/v1/appointments/admin').set(auth(token));
    expect(all.status).toBe(200);
    expect(all.body.data.counts).toMatchObject({ all: 2, new: 1, scheduled: 1 });
    const old = all.body.data.viewingRequests.find((v) => v.renter.name === 'Old Booker');
    expect(old).toMatchObject({ status: 'scheduled', storedStatus: 'confirmed', source: 'slot_booking', time: '09:00', property: { title: 'Palm Villa' } });
    expect(old.owner).toMatchObject({ role: 'LANDLORD' });

    const scheduled = await api().get('/api/v1/appointments/admin?status=scheduled').set(auth(token));
    expect(scheduled.body.data.viewingRequests.map((v) => v.renter.name)).toEqual(['Old Booker']);
    const search = await api().get('/api/v1/appointments/admin?search=palm').set(auth(token));
    expect(search.body.data.viewingRequests).toHaveLength(2);
    const byDate = await api().get(`/api/v1/appointments/admin?from=${inDays(4)}&to=${inDays(6)}`).set(auth(token));
    expect(byDate.body.data.viewingRequests).toHaveLength(1);
    const byListing = await api().get(`/api/v1/appointments/admin?propertyId=${listing._id}`).set(auth(token));
    expect(byListing.body.data.counts.all).toBe(2);
  });

  test('status changes and notes are saved and recorded in the activity log', async () => {
    const owner = await createUser({ role: 'AGENCY', email: 'agency@owner.test' });
    const listing = await createProperty(owner);
    const { token: renterToken } = await session('USER');
    const created = (await request(renterToken, { propertyId: String(listing._id), date: inDays(2), timeWindow: 'morning' })).body.data;
    await flushEmails();
    sentEmails.length = 0;

    const { user: admin, token } = await session('ADMIN');
    const url = `/api/v1/appointments/admin/${created._id}`;
    expect((await api().patch(url).set(auth(token)).send({ status: 'done' })).status).toBe(400);
    expect((await api().patch(url).set(auth(renterToken)).send({ status: 'contacted' })).status).toBe(403);

    for (const status of ['contacted', 'scheduled', 'completed']) {
      const res = await api().patch(url).set(auth(token)).send({ status });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(status);
    }
    const noted = await api().patch(url).set(auth(token)).send({ adminNote: 'Owner confirmed by phone.' });
    expect(noted.body.data.adminNote).toBe('Owner confirmed by phone.');

    const logs = await AuditLog.find({ 'entity.type': 'viewing_request', 'entity.id': created._id }).sort({ createdAt: 1, _id: 1 });
    expect(logs.map((l) => l.after.status ?? l.after.adminNote)).toEqual(['contacted', 'scheduled', 'completed', 'Owner confirmed by phone.']);
    expect(logs[0]).toMatchObject({ action: 'update', before: { status: 'new' }, changedFields: ['status'] });
    expect(String(logs[0].actor.userId)).toBe(String(admin._id));

    await flushEmails();
    expect(recipients()).not.toContain(owner.email); // nobody is emailed on a status change
  });

  test('an old booking can be moved along the new pipeline', async () => {
    const owner = await createUser({ role: 'LANDLORD' });
    const listing = await createProperty(owner);
    const old = await Appointment.create({
      property: listing._id, owner: owner._id, customerName: 'Old', email: 'old@example.com', phone: '1',
      date: new Date(), time: '10:00', status: 'pending',
    });
    const { token } = await session('ADMIN');
    const url = `/api/v1/appointments/admin/${old._id}`;
    // 'new' already: nothing changes, nothing is logged
    expect((await api().patch(url).set(auth(token)).send({ status: 'new' })).body.data.storedStatus).toBe('pending');
    expect(await AuditLog.countDocuments({ 'entity.id': old._id })).toBe(0);
    const res = await api().patch(url).set(auth(token)).send({ status: 'cancelled' });
    expect(res.body.data).toMatchObject({ status: 'cancelled', storedStatus: 'cancelled' });
    expect(await AuditLog.countDocuments({ 'entity.id': old._id })).toBe(1);
  });
});


describe('owner contact details', () => {
  test('the public and renters never get the owner email or phone; admins do', async () => {
    const owner = await createUser({ role: 'AGENT', email: 'private@owner.test', phone: '+1 242 555 0199' });
    const listing = await createProperty(owner);
    const { token: renterToken } = await session('USER');
    const { token: adminToken } = await session('ADMIN');

    const pub = await api().get(`/api/v1/rental-properties/${listing._id}`);
    const asRenter = await api().get(`/api/v1/rental-properties/${listing._id}`).set(auth(renterToken));
    const list = await api().get('/api/v1/rental-properties').set(auth(renterToken));
    for (const res of [pub, asRenter, list]) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/private@owner\.test|555 0199/);
    }
    expect(pub.body.data.owner).toMatchObject({ role: 'AGENT' }); // the public summary stays

    const asAdmin = await api().get(`/api/v1/rental-properties/${listing._id}`).set(auth(adminToken));
    expect(asAdmin.body.data.createdBy.email).toBe('private@owner.test');
  });
});


describe('inquiries', () => {
  test('an inquiry goes to the admin team and the sender, never to the owner', async () => {
    const owner = await createUser({ role: 'LANDLORD', email: 'landlord@owner.test' });
    const listing = await createProperty(owner);
    const { user: renter, token } = await session('USER');

    const res = await api().post('/api/v1/inquiries').set(auth(token)).send({
      propertyId: String(listing._id), fullName: 'Ria Lee', email: renter.email, phone: '555', message: 'Is it <i>available</i>?',
    });
    expect(res.status).toBe(201);
    expect(String((await Inquiry.findById(res.body.data._id)).sentBy)).toBe(String(renter._id));

    // guests can still ask
    expect((await api().post('/api/v1/inquiries').send({
      propertyId: String(listing._id), fullName: 'Guest', email: 'guest@example.com', message: 'Hello',
    })).status).toBe(201);

    await flushEmails();
    expect(recipients()).not.toContain(owner.email);
    expect(recipients().filter((r) => r === ADMIN_INBOX)).toHaveLength(2);
    expect(recipients()).toEqual(expect.arrayContaining([renter.email, 'guest@example.com']));
    expect(sentEmails.find((m) => m.to === ADMIN_INBOX).html).toContain('&lt;i&gt;available&lt;/i&gt;');
  });

  test('admins change the status (logged); replies are signed by the Alora team', async () => {
    const owner = await createUser({ role: 'AGENT', firstName: 'Secret', lastName: 'Owner' });
    const listing = await createProperty(owner);
    const inquiry = await Inquiry.create({
      property: listing._id, landlord: owner._id, fullName: 'Ria', email: 'ria@example.com', message: 'Hi',
    });
    const { token: renterToken } = await session('USER');
    const { token } = await session('ADMIN');
    const url = `/api/v1/inquiries/admin/${inquiry._id}/status`;

    expect((await api().patch(url).set(auth(renterToken)).send({ status: 'closed' })).status).toBe(403);
    expect((await api().patch(url).set(auth(token)).send({ status: 'nope' })).status).toBe(400);
    const res = await api().patch(url).set(auth(token)).send({ status: 'read' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('read');

    const log = await AuditLog.findOne({ 'entity.type': 'inquiry', 'entity.id': inquiry._id });
    expect(log).toMatchObject({ action: 'update', before: { status: 'new' }, after: { status: 'read' } });

    const list = await api().get('/api/v1/inquiries/admin/all?status=read&search=ria').set(auth(token));
    expect(list.body.data.inquiries).toHaveLength(1);
    expect(list.body.data.counts).toMatchObject({ all: 1, read: 1, new: 0 });

    sentEmails.length = 0;
    const reply = await api().post(`/api/v1/inquiries/${inquiry._id}/reply`).set(auth(token)).send({ message: 'Yes, it is.' });
    expect(reply.status).toBe(200);
    await flushEmails();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].subject).toMatch(/Alora team/);
    expect(sentEmails[0].html).toContain('The Alora team');
    expect(sentEmails[0].html).not.toContain('Secret');
  });
});

describe('favourite check', () => {
  test('answers ?check=1 with data: null instead of a 404, and keeps the old 404 without it', async () => {
    const owner = await createUser({ role: 'LANDLORD', email: 'fav@owner.test' });
    const listing = await createProperty(owner);
    const { token } = await session('USER');
    const checked = await api().get(`/api/v1/favorites/${listing._id}?check=1`).set(auth(token));
    expect(checked.status).toBe(200);
    expect(checked.body.data).toBeNull();
    expect((await api().get(`/api/v1/favorites/${listing._id}`).set(auth(token))).status).toBe(404);
  });
});
