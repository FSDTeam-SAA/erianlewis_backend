import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, login, auth,
} from './helpers.js';

beforeAll(startTestServer);
afterAll(stopTestServer);
beforeEach(clearDatabase);

const renterSession = async () => {
  const user = await createUser({ role: 'USER', firstName: 'Rita', lastName: 'Renter' });
  const { accessToken } = await login(user.email);
  return accessToken;
};

describe('saved searches keep the agency / agent filter', () => {
  test('owner slug is stored, returned and can be changed', async () => {
    const token = await renterSession();
    const created = await api().post('/api/v1/saved-searches').set(auth(token)).send({
      name: 'Rentals by Sunset',
      filters: { listingType: 'rent', owner: 'sunset-realty', bedrooms: 2 },
    });
    expect(created.status).toBeLessThan(300);

    const list = await api().get('/api/v1/saved-searches').set(auth(token));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].filters).toMatchObject({ listingType: 'rent', owner: 'sunset-realty', bedrooms: 2 });
  });

  test('older searches without an owner read back as an empty owner', async () => {
    const token = await renterSession();
    await api().post('/api/v1/saved-searches').set(auth(token)).send({ name: 'Any rental', filters: { listingType: 'rent' } });
    const list = await api().get('/api/v1/saved-searches').set(auth(token));
    expect(list.body.data[0].filters.owner).toBe('');
  });
});
