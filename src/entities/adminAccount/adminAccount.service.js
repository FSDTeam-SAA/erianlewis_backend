import mongoose from 'mongoose';
import User from '../auth/auth.model.js';
import RoleType, { ADMIN_ROLES } from '../../lib/types.js';
import { revokeAllSessions } from '../../lib/session.js';
import { createPaginationInfo } from '../../lib/pagination.js';
import { MIN_PASSWORD_LENGTH } from '../user/user.service.js';

// Admin team accounts (ADMIN / SUPER_ADMIN), managed by the super admin only.
//
// - "deactivated" = accountStatus 'suspended': the admin cannot log in and all of
//   their sessions are ended. Reactivating lets them log in again.
// - delete = soft delete (deletedAt is set, the record is kept so the activity log
//   still shows who did what). A deleted admin's email cannot be reused.
// - The platform always keeps at least one active super admin, and a super admin
//   cannot deactivate, delete or demote their own account.

export class AdminAccountError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const PUBLIC_FIELDS = 'firstName lastName email phone role accountStatus createdAt updatedAt';
const EDITABLE_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'role'];

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toPublic = (user) => {
  const sessions = user.sessions || [];
  const lastActiveAt = sessions.reduce(
    (latest, s) => (s.lastUsedAt && (!latest || s.lastUsedAt > latest) ? s.lastUsedAt : latest),
    null,
  );
  return {
    _id: user._id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    status: user.accountStatus === 'suspended' ? 'deactivated' : 'active',
    activeSessions: sessions.length,
    lastActiveAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

const assertObjectId = (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AdminAccountError(404, 'Admin not found');
};

const findAdmin = async (id) => {
  assertObjectId(id);
  const admin = await User.findOne({ _id: id, role: { $in: ADMIN_ROLES }, deletedAt: null });
  if (!admin) throw new AdminAccountError(404, 'Admin not found');
  return admin;
};

const validateRole = (role) => {
  if (!ADMIN_ROLES.includes(role)) {
    throw new AdminAccountError(400, `Role must be one of: ${ADMIN_ROLES.join(', ')}`);
  }
};

const validatePassword = (password) => {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new AdminAccountError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
};

const normalizeEmail = (email) => {
  const value = typeof email === 'string' ? email.trim() : '';
  if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new AdminAccountError(400, 'A valid email is required');
  }
  return value;
};

// Any account (including deleted ones) already using this email, case-insensitively.
const assertEmailFree = async (email, exceptId = null) => {
  const filter = { email: { $regex: `^${escapeRegex(email)}$`, $options: 'i' } };
  if (exceptId) filter._id = { $ne: exceptId };
  const existing = await User.findOne(filter).select('deletedAt');
  if (!existing) return;
  throw new AdminAccountError(
    409,
    existing.deletedAt ? 'This email belongs to a deleted account' : 'Email already in use',
  );
};

const countOtherActiveSuperAdmins = (exceptId) =>
  User.countDocuments({
    _id: { $ne: exceptId },
    role: RoleType.SUPER_ADMIN,
    deletedAt: null,
    accountStatus: { $ne: 'suspended' },
  });

// The action would leave the platform without an active super admin.
const assertNotLastSuperAdmin = async (admin, message) => {
  if (admin.role !== RoleType.SUPER_ADMIN || admin.accountStatus === 'suspended') return;
  if ((await countOtherActiveSuperAdmins(admin._id)) === 0) throw new AdminAccountError(400, message);
};

const assertNotSelf = (admin, actorId, message) => {
  if (String(admin._id) === String(actorId)) throw new AdminAccountError(400, message);
};

const reload = async (id) => toPublic(await User.findById(id).select(`${PUBLIC_FIELDS} +sessions`));


// ── queries ───────────────────────────────────────────────────────────────────

export const listAdminsService = async ({ page = 1, limit = 25, search, role, status } = {}) => {
  const numericPage = Math.max(Number(page) || 1, 1);
  const numericLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);

  const filter = { role: { $in: ADMIN_ROLES }, deletedAt: null };
  if (role && ADMIN_ROLES.includes(role)) filter.role = role;
  if (status === 'deactivated') filter.accountStatus = 'suspended';
  if (status === 'active') filter.accountStatus = { $ne: 'suspended' };
  if (search) {
    const regex = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
    filter.$or = [{ firstName: regex }, { lastName: regex }, { email: regex }];
  }

  const [total, admins] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select(`${PUBLIC_FIELDS} +sessions`)
      .sort({ role: -1, createdAt: 1 }) // SUPER_ADMIN first, then oldest first
      .skip((numericPage - 1) * numericLimit)
      .limit(numericLimit),
  ]);

  return {
    admins: admins.map(toPublic),
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total),
  };
};

export const getAdminService = async (id) => {
  const admin = await findAdmin(id);
  return reload(admin._id);
};


// ── changes ───────────────────────────────────────────────────────────────────

export const createAdminService = async ({ firstName, lastName, email, phone, password, role = RoleType.ADMIN }) => {
  if (!firstName?.trim() || !lastName?.trim()) throw new AdminAccountError(400, 'First and last name are required');
  const cleanEmail = normalizeEmail(email);
  validateRole(role);
  validatePassword(password);
  await assertEmailFree(cleanEmail);

  const admin = await User.create({
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    email: cleanEmail,
    phone: phone?.trim() || undefined,
    password, // hashed by the model's pre-save hook
    role,
    accountStatus: 'active',
    isVerified: true,
    loginEnabled: true,
  });

  return reload(admin._id);
};

export const updateAdminService = async (id, body, actorId) => {
  const admin = await findAdmin(id);
  const updates = {};
  for (const field of EDITABLE_FIELDS) {
    if (body[field] !== undefined) updates[field] = body[field];
  }

  if (updates.firstName !== undefined || updates.lastName !== undefined) {
    for (const key of ['firstName', 'lastName']) {
      if (updates[key] === undefined) continue;
      updates[key] = String(updates[key]).trim();
      if (!updates[key]) throw new AdminAccountError(400, 'First and last name are required');
    }
  }

  if (updates.email !== undefined) {
    updates.email = normalizeEmail(updates.email);
    if (updates.email !== admin.email) await assertEmailFree(updates.email, admin._id);
  }

  if (updates.role !== undefined && updates.role !== admin.role) {
    validateRole(updates.role);
    assertNotSelf(admin, actorId, 'You cannot change your own role');
    if (updates.role !== RoleType.SUPER_ADMIN) {
      await assertNotLastSuperAdmin(admin, 'The platform needs at least one active super admin');
    }
  }

  if (updates.phone !== undefined) updates.phone = String(updates.phone).trim() || null;

  const roleChanged = updates.role !== undefined && updates.role !== admin.role;
  admin.set(updates);
  await admin.save();

  // The API re-reads the role on every request, but the dashboard keeps it in its
  // session: sign the admin out so they log in again with the new role.
  if (roleChanged) await revokeAllSessions(admin._id);

  return reload(admin._id);
};

export const setAdminActiveService = async (id, active, actorId) => {
  const admin = await findAdmin(id);

  if (!active) {
    assertNotSelf(admin, actorId, 'You cannot deactivate your own account');
    if (admin.accountStatus === 'suspended') throw new AdminAccountError(400, 'Admin is already deactivated');
    await assertNotLastSuperAdmin(admin, 'The platform needs at least one active super admin');
    admin.accountStatus = 'suspended';
    await admin.save();
    await revokeAllSessions(admin._id); // signs them out everywhere, immediately
  } else {
    if (admin.accountStatus !== 'suspended') throw new AdminAccountError(400, 'Admin is already active');
    admin.accountStatus = 'active';
    await admin.save();
  }

  return reload(admin._id);
};

export const resetAdminPasswordService = async (id, password) => {
  const admin = await findAdmin(id);
  validatePassword(password);
  admin.password = password; // hashed by the pre-save hook
  await admin.save();
  await revokeAllSessions(admin._id); // the old password's sessions end
  return reload(admin._id);
};

export const deleteAdminService = async (id, actorId) => {
  const admin = await findAdmin(id);
  assertNotSelf(admin, actorId, 'You cannot delete your own account');
  await assertNotLastSuperAdmin(admin, 'The platform needs at least one active super admin');

  admin.deletedAt = new Date();
  await admin.save();
  await revokeAllSessions(admin._id);
  return true;
};
