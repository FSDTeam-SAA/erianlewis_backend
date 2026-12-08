// Showcase data for a client demo: agencies, linked agents, a profile-only landlord, their
// listings (one with a hidden exact location) and a second admin. Run AFTER seedDemoData.js
// and the migrations (it needs the demo admin, islands and categories).
// Usage (from erianlewis_backend):  node scripts/seedShowcase.js
// Safe to re-run: profiles are found by email, and only listings owned by these showcase
// profiles are recreated. Nothing else is touched. Changes are logged as the demo admin.
import 'dotenv/config';
import mongoose from 'mongoose';

import User from '../src/entities/auth/auth.model.js';
import Island from '../src/entities/island/island.model.js';
import Category from '../src/entities/category/category.model.js';
import RentalProperty from '../src/entities/rentalProperty/rentalProperty.model.js';
import { createOwnerProfileService } from '../src/entities/ownerProfile/ownerProfile.service.js';
import { createAdminService } from '../src/entities/adminAccount/adminAccount.service.js';
import { runWithContext } from '../src/lib/requestContext.js';

const DEMO_DOMAIN = 'demo.alora.test';
const ADMIN_EMAIL = `admin@${DEMO_DOMAIN}`;
const TEAM_ADMIN = {
  firstName: 'Jordan', lastName: 'Team', email: `team@${DEMO_DOMAIN}`, role: 'ADMIN',
  password: process.env.SEED_TEAM_ADMIN_PASSWORD,
};

const img = (path, name) => ({
  url: `https://res.cloudinary.com/demo/image/upload/${path}`, publicId: `demo/${name}`, originalName: `${name}.jpg`,
});
const PHOTOS = [
  img('samples/landscapes/beach-boat.jpg', 'beach'),
  img('docs/house.jpg', 'house'),
  img('kitchen.jpg', 'kitchen'),
  img('samples/landscapes/landscape-panorama.jpg', 'panorama'),
  img('samples/landscapes/architecture-signs.jpg', 'street'),
  img('samples/landscapes/nature-mountains.jpg', 'mountains'),
];
const photoSet = (i) => [0, 1, 2].map((k) => PHOTOS[(i + k) % PHOTOS.length]);

// key, role, names, agency (for agents), islands, badge, tier, website, bio
const PROFILES = [
  { key: 'harbour', role: 'AGENCY', agencyName: 'Harbour Point Realty', firstName: 'Elaine', lastName: 'Rolle',
    email: `harbour@${DEMO_DOMAIN}`, islands: ['The Bahamas', 'Cayman Islands'], badge: 'Top agency', pricingTier: 'premium',
    websiteUrl: 'https://www.example.com', phone: '+1 242 555 0140',
    bio: 'Harbour Point Realty has helped families and investors find homes in Nassau, Paradise Island and Grand Cayman for over fifteen years.' },
  { key: 'coast', role: 'AGENCY', agencyName: 'Caribbean Coast Properties', firstName: 'Marlon', lastName: 'Greaves',
    email: `coast@${DEMO_DOMAIN}`, islands: ['Barbados', 'Saint Lucia'], badge: 'Verified', pricingTier: 'standard',
    websiteUrl: 'https://www.example.org', phone: '+1 246 555 0150',
    bio: 'Rentals and sales along the west and south coasts of Barbados and in Rodney Bay, Saint Lucia.' },
  { key: 'nadia', role: 'AGENT', agency: 'harbour', firstName: 'Nadia', lastName: 'Forbes',
    email: `nadia@${DEMO_DOMAIN}`, islands: ['The Bahamas'], badge: 'Featured agent', pricingTier: 'standard',
    bio: 'Agent at Harbour Point Realty, specialising in Paradise Island and Cable Beach rentals.' },
  { key: 'devon', role: 'AGENT', agency: 'harbour', firstName: 'Devon', lastName: 'Clarke',
    email: `devon@${DEMO_DOMAIN}`, islands: ['Cayman Islands'], badge: '', pricingTier: 'basic',
    bio: 'Agent at Harbour Point Realty for waterfront homes in Grand Cayman.' },
  { key: 'leah', role: 'AGENT', agency: 'coast', firstName: 'Leah', lastName: 'Joseph',
    email: `leah@${DEMO_DOMAIN}`, islands: ['Saint Lucia'], badge: 'Verified', pricingTier: 'basic',
    bio: 'Agent at Caribbean Coast Properties, based in Rodney Bay.' },
  { key: 'grace', role: 'LANDLORD', firstName: 'Grace', lastName: 'Williams',
    email: `grace@${DEMO_DOMAIN}`, islands: ['Grenada'], badge: '', pricingTier: 'basic',
    bio: 'Private owner of family homes in Grenada.' },
];

// owner key, title, island, category, type, price, beds, baths, sqft, city, street, lat, lng, hide
const LISTINGS = [
  ['harbour', 'Cable Beach Apartment with Pool', 'The Bahamas', 'Apartment', 'rent', 2400, 2, 2, 1150, 'Nassau', '18 West Bay Street', 25.0712, -77.4098, false],
  ['harbour', 'Lyford Cay Family Estate', 'The Bahamas', 'House', 'buy', 2950000, 5, 5, 5200, 'Nassau', '4 Lyford Cay Drive', 25.0262, -77.5205, false],
  ['nadia', 'Paradise Island Beach Condo', 'The Bahamas', 'Condo', 'rent', 3200, 2, 2, 1300, 'Paradise Island', '7 Casino Drive', 25.0855, -77.3221, true],
  ['devon', 'Waterfront Condo in George Town', 'Cayman Islands', 'Condo', 'buy', 875000, 3, 2, 1650, 'George Town', '22 North Church Street', 19.3022, -81.3857, false],
  ['coast', 'Rockley Beach Townhouse', 'Barbados', 'Townhouse', 'rent', 1950, 3, 2, 1500, 'Bridgetown', '9 Rockley Main Road', 13.0731, -59.5878, false],
  ['leah', 'Rodney Bay Hillside Villa', 'Saint Lucia', 'Villa', 'rent', 4100, 4, 4, 3100, 'Gros Islet', '3 Rodney Heights', 14.0817, -60.9493, true],
  ['grace', 'Grand Anse Family Home', 'Grenada', 'House', 'buy', 465000, 4, 3, 2300, "St. George's", '11 Grand Anse Road', 12.0189, -61.7612, false],
];

async function main() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(process.env.MONGO_URI);
  console.log(`Connected to database "${mongoose.connection.db.databaseName}"`);

  const admin = await User.findOne({ email: ADMIN_EMAIL });
  if (!admin) throw new Error(`Run scripts/seedDemoData.js first (${ADMIN_EMAIL} not found)`);
  const actor = { userId: admin._id, email: admin.email, name: 'Alora Admin', role: admin.role };

  await runWithContext({ actor }, async () => {
    // Second team admin (ADMIN role) to show several admins and the activity log.
    if (TEAM_ADMIN.password && !(await User.findOne({ email: TEAM_ADMIN.email }))) {
      await createAdminService(TEAM_ADMIN);
      console.log(`created admin ${TEAM_ADMIN.email}`);
    }

    const islandId = {};
    for (const i of await Island.find({}, 'name')) islandId[i.name] = i._id;
    const catId = {};
    for (const c of await Category.find({}, 'name')) catId[c.name] = c._id;

    const owners = {};
    for (const p of PROFILES) {
      let user = await User.findOne({ email: p.email });
      if (!user) {
        const created = await createOwnerProfileService({
          ...p,
          islands: p.islands.map((n) => islandId[n]).filter(Boolean),
          agencyId: p.agency ? owners[p.agency]._id : undefined,
        });
        user = await User.findById(created._id);
        console.log(`created ${p.role.toLowerCase()} ${p.agencyName || `${p.firstName} ${p.lastName}`} (${user.slug || 'no public page'})`);
      }
      owners[p.key] = user;
    }

    const ownerIds = Object.values(owners).map((u) => u._id);
    const removed = await RentalProperty.deleteMany({ createdBy: { $in: ownerIds } });
    if (removed.deletedCount) console.log(`removed ${removed.deletedCount} earlier showcase listings`);

    for (const [idx, [key, title, island, cat, listingType, price, beds, baths, sqft, city, street, lat, lng, hide]] of LISTINGS.entries()) {
      const owner = owners[key];
      await RentalProperty.create({
        basicInformation: { propertyTitle: title, propertyType: catId[cat], monthlyRent: price, preferredCurrency: 'USD', priceUsd: price,
          details: `${title} in ${city}, ${island}. Bright and well kept, close to beaches, shops and restaurants.` },
        address: { streetNumber: street, cityTown: city, island: islandId[island] },
        location: { address: `${street}, ${city}, ${island}`, lat, lng, geo: { type: 'Point', coordinates: [lng, lat] } },
        hideExactLocation: hide,
        propertyDetails: { bedrooms: beds, bathrooms: baths, squareFeet: sqft, lotSizeSqFt: sqft * 2, yearBuilt: 2008 + idx, parkingSpaces: 2 },
        rentalTerms: { leaseTerm: { monthToMonth: false, sixMonths: true, twelveMonths: true },
          additional: { utilitiesIncluded: idx % 2 === 0, furnished: true, petFriendly: idx % 3 === 0 } },
        amenities: { amenities: ['Air Conditioning', 'WiFi', 'Swimming Pool', 'Security', 'Balcony', 'Ocean View'].filter((_, k) => (k + idx) % 3 !== 0),
          parkingType: 'Covered Parking', hoaFeesMonthly: 150, propertyTaxAmount: 2100 },
        financials: { occupancyStatus: 'Vacant', rentalIncome: 0, operatingExpenses: 400 },
        propertyFeatures: { parkingAvailability: 'Yes', numberOfParkingSpaces: 2, elevator: cat === 'Condo', loadingDock: false,
          accessibilityFeatures: [], securityFeatures: ['Gated'] },
        utilitiesInfrastructure: { electricityAvailability: true, waterAvailability: true, roadAccess: true, sewerAvailable: true,
          internetAvailability: true, backupPower: true },
        propertyTaxAnnual: 2100 + idx * 120,
        unitDetails: [],
        photos: photoSet(idx),
        createdBy: owner._id, createdByRole: owner.role, listingType, status: 'active', views: 25 + idx * 17,
      });
      console.log(`listing: ${title} (${owner.slug || owner.email})${hide ? ' [exact location hidden]' : ''}`);
    }
  });

  console.log('\nPublic pages: /agencies, /agents,',
    Object.values((await User.find({ email: { $in: PROFILES.map((p) => p.email) } }, 'slug role')))
      .filter((u) => u.slug).map((u) => `/${u.role === 'AGENCY' ? 'agencies' : 'agents'}/${u.slug}`).join(', '));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('Showcase seed failed:', err);
  await mongoose.disconnect();
  process.exit(1);
});
