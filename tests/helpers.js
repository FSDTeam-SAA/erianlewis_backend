import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongo;
let app;

// Starts an in-memory MongoDB, connects mongoose and loads the Express app.
export const startTestServer = async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  ({ app } = await import('../src/app.js'));
  return app;
};

export const stopTestServer = async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
};

export const clearDatabase = async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
};

export const api = () => request(app);

export const PASSWORD = 'Password123!';

// Creates a user directly in the DB (password hashed by the model hook).
export const createUser = async (overrides = {}) => {
  const { default: User } = await import('../src/entities/auth/auth.model.js');
  const n = Math.random().toString(36).slice(2, 8);
  return User.create({
    firstName: 'Test',
    lastName: n,
    email: `${n}@example.com`,
    password: PASSWORD,
    role: 'USER',
    accountStatus: 'active',
    isVerified: true,
    ...overrides,
  });
};

// Logs in through the real endpoint and returns { accessToken, refreshToken, res }.
export const login = async (email, password = PASSWORD) => {
  const res = await api().post('/api/v1/auth/login').send({ email, password });
  return { ...(res.body?.data || {}), res };
};

export const auth = (token) => ({ Authorization: `Bearer ${token}` });
