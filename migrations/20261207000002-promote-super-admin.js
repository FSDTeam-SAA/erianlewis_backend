// M0 — Promote one existing admin to SUPER_ADMIN.
// Set SUPER_ADMIN_EMAIL in .env to the email of an existing ADMIN account.
// Does nothing if the variable is missing, the account does not exist,
// or it is already a super admin. Never creates or deletes accounts.
import dotenv from 'dotenv';

dotenv.config();

const email = () => (process.env.SUPER_ADMIN_EMAIL || '').trim();

export const up = async (db) => {
  if (!email()) {
    console.log('[promote-super-admin] SUPER_ADMIN_EMAIL not set — skipped');
    return;
  }

  const users = db.collection('users');
  const user = await users.findOne({ email: email() }, { projection: { role: 1 } });

  if (!user) {
    console.log(`[promote-super-admin] no account with email ${email()} — skipped`);
    return;
  }
  if (user.role === 'SUPER_ADMIN') {
    console.log('[promote-super-admin] already SUPER_ADMIN — nothing to do');
    return;
  }
  if (user.role !== 'ADMIN') {
    throw new Error(`[promote-super-admin] ${email()} has role ${user.role}; only an ADMIN account can be promoted`);
  }

  await users.updateOne({ _id: user._id }, { $set: { role: 'SUPER_ADMIN' } });
  console.log(`[promote-super-admin] ${email()} promoted to SUPER_ADMIN`);
};

export const down = async (db) => {
  if (!email()) return;
  await db.collection('users').updateOne(
    { email: email(), role: 'SUPER_ADMIN' },
    { $set: { role: 'ADMIN' } }
  );
};
