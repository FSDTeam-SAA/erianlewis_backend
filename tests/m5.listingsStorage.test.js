import fs from 'fs';
import path from 'path';
import {
  startTestServer, stopTestServer, clearDatabase, api, createUser, createProperty, login, auth,
} from './helpers.js';

// A 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let User;
let RentalProperty;
let AuditLog;
let Category;
let Island;
let storage;
const createdFiles = [];

beforeAll(async () => {
  process.env.STORAGE_DRIVER = 'local';
  process.env.SERVER_URL = 'http://localhost:5999';
  await startTestServer();
  ({ default: User } = await import('../src/entities/auth/auth.model.js'));
  ({ default: RentalProperty } = await import('../src/entities/rentalProperty/rentalProperty.model.js'));
  ({ default: AuditLog } = await import('../src/entities/auditLog/auditLog.model.js'));
  ({ default: Category } = await import('../src/entities/category/category.model.js'));
  ({ default: Island } = await import('../src/entities/island/island.model.js'));
  storage = await import('../src/lib/storage.js');
});
afterAll(async () => {
  // remove files this test stored under uploads/
  for (const publicId of createdFiles) await storage.removeFile(publicId);
  delete process.env.STORAGE_DRIVER;
  await stopTestServer();
});
beforeEach(clearDatabase);

const session = async (role) => {
  const user = await createUser({ role, firstName: 'Sam', lastName: role });
  const { accessToken } = await login(user.email);
  return { user, token: accessToken };
};

const listingFields = async () => {
  const category = await Category.create({ name: 'Villa' });
  const island = await Island.create({ name: 'Andros' });
  return {
    basicInformation: JSON.stringify({ propertyTitle: 'Admin listed villa', propertyType: String(category._id), monthlyRent: 2500 }),
    address: JSON.stringify({ streetNumber: '7', cityTown: 'Fresh Creek', island: String(island._id) }),
    location: JSON.stringify({ lat: 24.7, lng: -77.8, address: '7 Fresh Creek' }),
    listingType: 'rent',
  };
};

const adminCreate = (token, fields, photos = 1) => {
  let req = api().post('/api/v1/rental-properties/admin').set(auth(token));
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  for (let i = 0; i < photos; i += 1) req = req.attach('photos', PNG, { filename: `photo${i}.png`, contentType: 'image/png' });
  return req;
};

const fileOf = (publicId) => path.join(storage.UPLOAD_ROOT, publicId.replace(/^local\//, ''));

describe('storage driver', () => {
  test('local driver stores files under uploads/ and removeFile deletes them', async () => {
    expect(storage.getStorageDriver()).toBe('local');
    const tmp = path.join(storage.UPLOAD_ROOT, 'images', `tmp-${Date.now()}.png`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, PNG);
    const stored = await storage.storeFile(tmp, { folder: 'test-folder', publicId: `t-${Date.now()}`, originalName: 'x.png' });
    expect(stored.url).toMatch(/^http:\/\/localhost:5999\/uploads\/test-folder\/t-\d+\.png$/);
    expect(stored.publicId).toMatch(/^local\/test-folder\//);
    expect(fs.existsSync(fileOf(stored.publicId))).toBe(true);
    expect(fs.existsSync(tmp)).toBe(false);
    expect(storage.publicIdFromUrl(stored.url)).toBe(stored.publicId);

    // served to other origins (admin / website), sandboxed, and not behind the API rate limiter
    const served = await api().get(new URL(stored.url).pathname);
    expect(served.status).toBe(200);
    expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(served.headers['content-security-policy']).toContain('sandbox');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.headers['ratelimit-limit'] ?? served.headers['x-ratelimit-limit']).toBeUndefined();

    await storage.removeFile(stored.publicId);
    expect(fs.existsSync(fileOf(stored.publicId))).toBe(false);
    fs.rmSync(path.join(storage.UPLOAD_ROOT, 'test-folder'), { recursive: true, force: true });
  });

  test('removeFile never leaves the uploads folder and never throws', async () => {
    await expect(storage.removeFile('local/../../package.json')).resolves.toBeUndefined();
    expect(fs.existsSync(path.resolve(storage.UPLOAD_ROOT, '../package.json'))).toBe(true);
    await expect(storage.removeFile('')).resolves.toBeUndefined();
  });

  test('publicIdFromUrl keeps the old Cloudinary format', () => {
    expect(storage.publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/v1/user-profile/abc.jpg')).toBe('user-profile/abc');
  });
});

describe('admin listing create', () => {
  test('admin creates a listing with photos for a landlord; activity is logged', async () => {
    const { user: admin, token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    const res = await adminCreate(token, { ...(await listingFields()), ownerId: String(landlord._id) }, 2);
    expect(res.status).toBe(201);
    const listing = await RentalProperty.findById(res.body.data._id);
    expect(String(listing.createdBy)).toBe(String(landlord._id));
    expect(listing.createdByRole).toBe('LANDLORD');
    expect(listing.photos).toHaveLength(2);
    listing.photos.forEach((p) => {
      createdFiles.push(p.publicId);
      expect(p.url).toMatch(/\/uploads\/rental-properties\//);
      expect(fs.existsSync(fileOf(p.publicId))).toBe(true);
    });
    const served = await api().get(new URL(listing.photos[0].url).pathname);
    expect(served.status).toBe(200);

    const log = await AuditLog.findOne({ 'entity.id': listing._id, action: 'create' });
    expect(String(log.actor.userId)).toBe(String(admin._id));
  });

  test('owner is required and must be a landlord / agency / agent', async () => {
    const { token } = await session('ADMIN');
    const renter = await createUser({ role: 'USER' });
    const fields = await listingFields();
    expect((await adminCreate(token, fields, 0)).body.message).toBe('Choose the owner of this listing');
    expect((await adminCreate(token, { ...fields, ownerId: String(renter._id) }, 0)).status).toBe(400);
    const deleted = await createUser({ role: 'AGENT', deletedAt: new Date() });
    expect((await adminCreate(token, { ...fields, ownerId: String(deleted._id) }, 0)).status).toBe(400);
    expect(await RentalProperty.countDocuments()).toBe(0);
  });

  test('only admins can use the admin create and change-owner endpoints', async () => {
    // Owners cannot sign in at all (M8); a renter stands in for "not an admin".
    const { token } = await session('USER');
    const landlord = await createUser({ role: 'LANDLORD' });
    const res = await adminCreate(token, { ...(await listingFields()), ownerId: String(landlord._id) }, 0);
    expect(res.status).toBe(403);
    const listing = await createProperty(landlord);
    expect((await api().put(`/api/v1/rental-properties/admin/${listing._id}/owner`).set(auth(token))
      .send({ ownerId: String(landlord._id) })).status).toBe(403);
  });
});

describe('change owner', () => {
  test('admin moves a listing to an agency; logged with before / after', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    const agency = await createUser({ role: 'AGENCY', slug: 'blue-hole-homes', business: { businessName: 'Blue Hole Homes' } });
    const listing = await createProperty(landlord);

    const res = await api().put(`/api/v1/rental-properties/admin/${listing._id}/owner`).set(auth(token))
      .send({ ownerId: String(agency._id) });
    expect(res.status).toBe(200);
    expect(res.body.data.owner).toMatchObject({ role: 'AGENCY', name: 'Blue Hole Homes', slug: 'blue-hole-homes' });
    const stored = await RentalProperty.findById(listing._id);
    expect(String(stored.createdBy)).toBe(String(agency._id));
    expect(stored.createdByRole).toBe('AGENCY');

    const log = await AuditLog.findOne({ 'entity.id': listing._id, action: 'update' });
    expect(log.changedFields).toEqual(expect.arrayContaining(['createdBy', 'createdByRole']));
    expect(String(log.before.createdBy)).toBe(String(landlord._id));
    expect(String(log.after.createdBy)).toBe(String(agency._id));

    expect((await api().put(`/api/v1/rental-properties/admin/${listing._id}/owner`).set(auth(token))
      .send({ ownerId: 'nope' })).status).toBe(400);
    const renter = await createUser({ role: 'USER' });
    expect((await api().put(`/api/v1/rental-properties/admin/${listing._id}/owner`).set(auth(token))
      .send({ ownerId: String(renter._id) })).status).toBe(400);
    expect((await api().put('/api/v1/rental-properties/admin/64b000000000000000000000/owner').set(auth(token))
      .send({ ownerId: String(agency._id) })).status).toBe(404);
  });
});

describe('update', () => {
  test('removePhotos deletes chosen photos; new photos are added', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    const created = await adminCreate(token, { ...(await listingFields()), ownerId: String(landlord._id) }, 2);
    const [first, second] = created.body.data.photos;
    createdFiles.push(first.publicId, second.publicId);

    const res = await api().put(`/api/v1/rental-properties/${created.body.data._id}`).set(auth(token))
      .field('removePhotos', JSON.stringify([first.publicId]))
      .attach('photos', PNG, { filename: 'new.png', contentType: 'image/png' });
    expect(res.status).toBe(200);
    const urls = res.body.data.photos.map((p) => p.publicId);
    expect(urls).not.toContain(first.publicId);
    expect(urls).toContain(second.publicId);
    expect(urls).toHaveLength(2);
    createdFiles.push(...urls);
    expect(fs.existsSync(fileOf(first.publicId))).toBe(false);
  });

  test('a general update never reassigns the owner; partial updates work', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    const other = await createUser({ role: 'LANDLORD' });
    const listing = await createProperty(landlord);

    const res = await api().put(`/api/v1/rental-properties/${listing._id}`).set(auth(token))
      .send({ createdBy: String(other._id), createdByRole: 'AGENCY', basicInformation: { propertyTitle: 'Renamed' } });
    expect(res.status).toBe(200);
    let stored = await RentalProperty.findById(listing._id);
    expect(String(stored.createdBy)).toBe(String(landlord._id));
    expect(stored.basicInformation.propertyTitle).toBe('Renamed');
    expect(stored.location.lat).toBe(25.06); // untouched without a location in the body
    expect(stored.createdByRole).toBe('LANDLORD');
  });
});

describe('owner logo upload', () => {
  test('stores the logo, replaces an earlier uploaded one, rejects other files', async () => {
    const { token } = await session('ADMIN');
    const agency = await createUser({ role: 'AGENCY', business: { businessName: 'Logo Co' } });
    const upload = (buffer, name, type) => api().post(`/api/v1/owner-profiles/${agency._id}/logo`).set(auth(token))
      .attach('logo', buffer, { filename: name, contentType: type });

    const first = await upload(PNG, 'logo.png', 'image/png');
    expect(first.status).toBe(200);
    expect(first.body.data.logo).toMatch(/\/uploads\/owner-logos\//);
    const firstId = storage.publicIdFromUrl(first.body.data.logo);
    expect(fs.existsSync(fileOf(firstId))).toBe(true);

    const second = await upload(PNG, 'logo2.png', 'image/png');
    const secondId = storage.publicIdFromUrl(second.body.data.logo);
    createdFiles.push(secondId);
    expect(fs.existsSync(fileOf(firstId))).toBe(false);
    expect(fs.existsSync(fileOf(secondId))).toBe(true);

    const bad = await upload(Buffer.from('hello'), 'notes.txt', 'text/plain');
    expect(bad.status).toBe(400);
    expect((await User.findById(agency._id)).logo).toBe(second.body.data.logo);

    expect((await api().post(`/api/v1/owner-profiles/${agency._id}/logo`).set(auth(token))).status).toBe(400);
  });
});

describe('hide exact location', () => {
  test('public and renters see an approximate area; admins see the exact pin', async () => {
    const landlord = await createUser({ role: 'LANDLORD' });
    const { token: renterToken } = await session('USER');
    const { token: adminToken } = await session('ADMIN');
    const listing = await createProperty(landlord, {
      hideExactLocation: true,
      location: { address: '12 Hidden Lane', lat: 25.06789, lng: -77.34567, geo: { type: 'Point', coordinates: [-77.34567, 25.06789] } },
    });

    const pub = (await api().get(`/api/v1/rental-properties/${listing._id}`)).body.data;
    expect(pub.location).toMatchObject({ lat: 25.07, lng: -77.35, approximate: true, address: 'Nassau, Nassau' });
    expect(pub.location.geo).toBeUndefined();
    expect(pub.address.streetNumber).toBe('');

    const list = (await api().get('/api/v1/rental-properties')).body.data.properties[0];
    expect(list.location.lat).toBe(25.07);
    const pin = (await api().get('/api/v1/rental-properties/map-pins')).body.data.pins[0];
    expect(pin.location).toMatchObject({ lat: 25.07, lng: -77.35, approximate: true });

    const renter = (await api().get(`/api/v1/rental-properties/${listing._id}`).set(auth(renterToken))).body.data;
    expect(renter.location.lat).toBe(25.07);
    const admin = (await api().get(`/api/v1/rental-properties/${listing._id}`).set(auth(adminToken))).body.data;
    expect(admin.location.address).toBe('12 Hidden Lane');
  });

  test('the flag is saved from multipart forms', async () => {
    const { token } = await session('ADMIN');
    const landlord = await createUser({ role: 'LANDLORD' });
    const listing = await createProperty(landlord);
    await api().put(`/api/v1/rental-properties/${listing._id}`).set(auth(token)).field('hideExactLocation', 'true').expect(200);
    expect((await RentalProperty.findById(listing._id)).hideExactLocation).toBe(true);
    await api().put(`/api/v1/rental-properties/${listing._id}`).set(auth(token)).field('hideExactLocation', 'false').expect(200);
    expect((await RentalProperty.findById(listing._id)).hideExactLocation).toBe(false);
  });
});

describe('retainedPhotoUrls (listing edit form)', () => {
  test('photos not listed are removed', async () => {
    const { token: adminToken } = await session('ADMIN');
    const token = adminToken;
    const landlord = await createUser({ role: 'LANDLORD' });
    const created = await adminCreate(adminToken, { ...(await listingFields()), ownerId: String(landlord._id) }, 2);
    const [keep, drop] = created.body.data.photos;
    createdFiles.push(keep.publicId);
    const res = await api().put(`/api/v1/rental-properties/${created.body.data._id}`).set(auth(token))
      .field('retainedPhotoUrls', JSON.stringify([keep.url]));
    expect(res.status).toBe(200);
    expect(res.body.data.photos.map((p) => p.url)).toEqual([keep.url]);
    expect(fs.existsSync(fileOf(drop.publicId))).toBe(false);
  });
});
