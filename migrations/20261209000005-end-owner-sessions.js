// M8 — End every login session of landlord, agency and agent accounts.
// Client decision (Dec 8): owners never sign in. The code already refuses owner
// logins, refresh tokens and access tokens; this migration also clears the stored
// sessions so no owner refresh token is left in the database.
//
// Only `sessions` and the legacy `refreshToken` are cleared. The accounts, their
// `loginEnabled` value, password hash, profile and listings are not changed.
// Safe to run more than once. Which accounts had sessions is kept (ids and counts,
// never tokens) in the `migration_end_owner_sessions` collection.
//
// `down` cannot bring sessions back: tokens are not kept, on purpose. If owner login
// is turned on again later, owners simply sign in again.

const OWNER_ROLES = ['LANDLORD', 'AGENCY', 'AGENT'];
const TRACK = 'migration_end_owner_sessions';

export const up = async (db) => {
  const users = db.collection('users');
  const filter = {
    role: { $in: OWNER_ROLES },
    $or: [{ 'sessions.0': { $exists: true } }, { refreshToken: { $nin: [null, ''] } }],
  };

  const affected = await users
    .find(filter, { projection: { _id: 1, role: 1, sessions: 1, refreshToken: 1 } })
    .toArray();

  if (affected.length) {
    await users.updateMany(
      { _id: { $in: affected.map((u) => u._id) } },
      { $set: { sessions: [], refreshToken: '' } },
    );
    await db.collection(TRACK).insertMany(affected.map((u) => ({
      userId: u._id,
      role: u.role,
      sessionsEnded: Array.isArray(u.sessions) ? u.sessions.length : 0,
      hadLegacyToken: Boolean(u.refreshToken),
      at: new Date(),
    })));
  }

  console.log(`[end-owner-sessions] ended the sessions of ${affected.length} owner account(s)`);
};

export const down = async () => {
  console.log('[end-owner-sessions] nothing to undo: ended sessions cannot be restored (owners sign in again if login is re-enabled)');
};
