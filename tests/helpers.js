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

// Creates a minimal valid listing owned by `owner` (directly in the DB, not logged).
export const createProperty = async (owner, overrides = {}) => {
  const { default: Category } = await import('../src/entities/category/category.model.js');
  const { default: Island } = await import('../src/entities/island/island.model.js');
  const { default: RentalProperty } = await import('../src/entities/rentalProperty/rentalProperty.model.js');
  const category = (await Category.findOne({ name: 'House' })) || (await Category.create({ name: 'House' }));
  const island = (await Island.findOne({ name: 'Nassau' })) || (await Island.create({ name: 'Nassau' }));
  const n = Math.random().toString(36).slice(2, 6);
  return RentalProperty.create({
    basicInformation: { propertyTitle: `Test home ${n}`, propertyType: category._id, monthlyRent: 1500, preferredCurrency: 'USD' },
    address: { streetNumber: '1', cityTown: 'Nassau', island: island._id },
    location: { address: '1 Bay St', lat: 25.06, lng: -77.34, geo: { type: 'Point', coordinates: [-77.34, 25.06] } },
    createdBy: owner._id,
    createdByRole: owner.role,
    ...overrides,
  });
};
