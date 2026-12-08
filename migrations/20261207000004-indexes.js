// M4 — Indexes for owner profiles and the listing owner filter.
// The app also creates these on start (Mongoose autoIndex); this migration makes sure
// they exist where autoIndex is turned off. Creating an index that already exists with
// the same options does nothing, so it is safe to run more than once.
// The unique slug index runs after 20261207000003, which gives every agency / agent a
// distinct slug; if two accounts still share one the migration stops with an error and
// changes nothing else.

const INDEXES = [
  { collection: 'users', key: { slug: 1 }, options: { name: 'slug_1', unique: true, sparse: true } },
  { collection: 'users', key: { agencyId: 1 }, options: { name: 'agencyId_1' } },
  { collection: 'users', key: { role: 1, deletedAt: 1 }, options: { name: 'role_1_deletedAt_1' } },
  { collection: 'rentalproperties', key: { createdBy: 1, status: 1 }, options: { name: 'createdBy_1_status_1' } },
];

export const up = async (db) => {
  for (const { collection, key, options } of INDEXES) {
    await db.collection(collection).createIndex(key, options);
  }
  console.log(`[indexes] ensured ${INDEXES.length} index(es)`);
};

export const down = async (db) => {
  for (const { collection, options } of INDEXES) {
    await db.collection(collection).dropIndex(options.name).catch(() => {});
  }
  console.log('[indexes] dropped the indexes added by this migration');
};
