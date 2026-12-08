// M4 — Owner profile fields.
// 1. Existing landlord / agency / agent accounts keep their login: `loginEnabled`
//    is written as `true` where it is missing (that is already what the app reads
//    for a missing value; this only makes it explicit).
// 2. Every existing agency and agent gets a public page address (`slug`) built from
//    its business name or its name ("sunset-realty", "jane-doe-2", ...).
// Nothing is deleted or overwritten: accounts that already have a slug are skipped.
// Safe to run more than once. `down` removes only what this migration added; the ids
// it changed are kept in the `migration_owner_profile_fields` collection for that.
import { slugify, uniqueSlug, displayNameOf } from '../src/lib/ownerProfile.js';

const OWNER_ROLES = ['LANDLORD', 'AGENCY', 'AGENT'];
const PUBLIC_PROFILE_ROLES = ['AGENCY', 'AGENT'];
const TRACK = 'migration_owner_profile_fields';

export const up = async (db) => {
  const users = db.collection('users');
  const track = db.collection(TRACK);

  // 1. loginEnabled
  const missingLogin = await users
    .find({ role: { $in: OWNER_ROLES }, loginEnabled: { $exists: false } }, { projection: { _id: 1 } })
    .toArray();
  if (missingLogin.length) {
    const ids = missingLogin.map((u) => u._id);
    await users.updateMany({ _id: { $in: ids } }, { $set: { loginEnabled: true } });
    await track.insertMany(ids.map((id) => ({ userId: id, field: 'loginEnabled', at: new Date() })));
  }

  // 2. slugs, oldest account first so it gets the plain name
  const cursor = users
    .find(
      { role: { $in: PUBLIC_PROFILE_ROLES }, $or: [{ slug: { $exists: false } }, { slug: null }, { slug: '' }] },
      { projection: { _id: 1, role: 1, entityType: 1, firstName: 1, lastName: 1, 'business.businessName': 1 } },
    )
    .sort({ createdAt: 1, _id: 1 });

  let slugs = 0;
  for await (const user of cursor) {
    const base = slugify(displayNameOf(user)) || `profile-${String(user._id).slice(-6)}`;
    const slug = await uniqueSlug(base, async (candidate) => !!(await users.findOne({ slug: candidate }, { projection: { _id: 1 } })));
    await users.updateOne({ _id: user._id }, { $set: { slug } });
    await track.insertOne({ userId: user._id, field: 'slug', value: slug, at: new Date() });
    slugs += 1;
  }

  console.log(`[owner-profile-fields] loginEnabled set on ${missingLogin.length} account(s), slugs created for ${slugs} account(s)`);
};

export const down = async (db) => {
  const users = db.collection('users');
  const track = db.collection(TRACK);
  const rows = await track.find({}).toArray();

  const loginIds = rows.filter((r) => r.field === 'loginEnabled').map((r) => r.userId);
  if (loginIds.length) await users.updateMany({ _id: { $in: loginIds } }, { $unset: { loginEnabled: '' } });

  let slugs = 0;
  for (const row of rows.filter((r) => r.field === 'slug')) {
    // Only if the slug is still the one this migration set.
    const result = await users.updateOne({ _id: row.userId, slug: row.value }, { $unset: { slug: '' } });
    slugs += result.modifiedCount;
  }
  await track.drop().catch(() => {});
  console.log(`[owner-profile-fields] restored loginEnabled on ${loginIds.length} account(s), removed ${slugs} slug(s)`);
};
