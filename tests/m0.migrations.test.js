import crypto from 'crypto';
import mongoose from 'mongoose';
import { startTestServer, stopTestServer, clearDatabase } from './helpers.js';
import * as userSessions from '../migrations/20261207000001-user-sessions.js';
import * as promoteSuperAdmin from '../migrations/20261207000002-promote-super-admin.js';

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
let users;

beforeAll(async () => {
  await startTestServer();
  users = mongoose.connection.db.collection('users');
});
afterAll(stopTestServer);
beforeEach(clearDatabase);

describe('20261207000001-user-sessions', () => {
  test('copies legacy refresh tokens into sessions, is idempotent and reversible', async () => {
    await users.insertMany([
      { email: 'a@example.com', refreshToken: 'legacy-token-a' },
      { email: 'b@example.com', refreshToken: '' },
      { email: 'c@example.com' },
    ]);
    const db = mongoose.connection.db;

    await userSessions.up(db);
    await userSessions.up(db); // second run changes nothing

    const a = await users.findOne({ email: 'a@example.com' });
    expect(a.sessions).toHaveLength(1);
    expect(a.sessions[0].tokenHash).toBe(hash('legacy-token-a'));
    expect(a.refreshToken).toBe('legacy-token-a'); // untouched
    expect((await users.findOne({ email: 'b@example.com' })).sessions).toBeUndefined();
    expect((await users.findOne({ email: 'c@example.com' })).sessions).toBeUndefined();

    await userSessions.down(db);
    expect((await users.findOne({ email: 'a@example.com' })).sessions).toHaveLength(0);
    expect(await users.countDocuments()).toBe(3); // no data deleted
  });
});

describe('20261207000002-promote-super-admin', () => {
  const db = () => mongoose.connection.db;
  afterEach(() => { delete process.env.SUPER_ADMIN_EMAIL; });

  test('skips when SUPER_ADMIN_EMAIL is not set', async () => {
    await users.insertOne({ email: 'admin@example.com', role: 'ADMIN' });
    await promoteSuperAdmin.up(db());
    expect((await users.findOne({ email: 'admin@example.com' })).role).toBe('ADMIN');
  });

  test('promotes the named ADMIN, idempotently, and can be reverted', async () => {
    process.env.SUPER_ADMIN_EMAIL = 'admin@example.com';
    await users.insertMany([
      { email: 'admin@example.com', role: 'ADMIN' },
      { email: 'other@example.com', role: 'ADMIN' },
    ]);
    await promoteSuperAdmin.up(db());
    await promoteSuperAdmin.up(db());
    expect((await users.findOne({ email: 'admin@example.com' })).role).toBe('SUPER_ADMIN');
    expect((await users.findOne({ email: 'other@example.com' })).role).toBe('ADMIN');

    await promoteSuperAdmin.down(db());
    expect((await users.findOne({ email: 'admin@example.com' })).role).toBe('ADMIN');
  });

  test('refuses to promote a non-admin account', async () => {
    process.env.SUPER_ADMIN_EMAIL = 'renter@example.com';
    await users.insertOne({ email: 'renter@example.com', role: 'USER' });
    await expect(promoteSuperAdmin.up(db())).rejects.toThrow(/only an ADMIN/);
    expect((await users.findOne({ email: 'renter@example.com' })).role).toBe('USER');
  });
});
