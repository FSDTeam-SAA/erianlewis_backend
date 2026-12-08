// M0 — Multi-session login.
// Copies each user's existing single refresh token into the new `sessions`
// array (stored as a SHA-256 hash), so nobody is logged out by the upgrade.
// The legacy `refreshToken` field is left untouched. Safe to run more than once.
import crypto from 'crypto';
import { ObjectId } from 'mongodb';

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const up = async (db) => {
  const users = db.collection('users');
  const cursor = users.find(
    { refreshToken: { $type: 'string', $ne: '' } },
    { projection: { _id: 1, refreshToken: 1, sessions: 1 } }
  );

  let migrated = 0;
  for await (const user of cursor) {
    const tokenHash = hashToken(user.refreshToken);
    const alreadyThere = (user.sessions || []).some((s) => s.tokenHash === tokenHash);
    if (alreadyThere) continue;

    await users.updateOne(
      { _id: user._id },
      {
        $push: {
          sessions: {
            _id: new ObjectId(),
            tokenHash,
            createdAt: new Date(),
            lastUsedAt: new Date(),
            ip: null,
            userAgent: 'migrated-from-legacy-refresh-token',
          },
        },
      }
    );
    migrated += 1;
  }

  console.log(`[user-sessions] migrated ${migrated} legacy refresh token(s) into sessions`);
};

export const down = async (db) => {
  // Removes only the sessions created by this migration; the legacy
  // `refreshToken` field still holds the original token.
  const result = await db.collection('users').updateMany(
    { 'sessions.userAgent': 'migrated-from-legacy-refresh-token' },
    { $pull: { sessions: { userAgent: 'migrated-from-legacy-refresh-token' } } }
  );
  console.log(`[user-sessions] removed migrated sessions from ${result.modifiedCount} user(s)`);
};
