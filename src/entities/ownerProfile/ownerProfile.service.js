import crypto from 'crypto';
import fs from 'fs';
import mongoose from 'mongoose';
import User from '../auth/auth.model.js';
import RentalProperty from '../rentalProperty/rentalProperty.model.js';
import Island from '../island/island.model.js';
import RoleType, { OWNER_ROLES, isOwnerRole } from '../../lib/types.js';
import { revokeAllSessions } from '../../lib/session.js';
import { createPaginationInfo } from '../../lib/pagination.js';
import { storeFile, removeFile, publicIdFromUrl } from '../../lib/storage.js';
import {
  PRICING_TIERS,
  PRICING_TIER_VALUES,
  PUBLIC_PROFILE_ROLES,
  SLUG_PATTERN,
  MAX_SLUG_LENGTH,
  hasPublicProfile,
  displayNameOf,
  uniqueSlug,
  normalizeWebsiteUrl,
} from '../../lib/ownerProfile.js';

// Landlord, agency and agent profiles, managed by admins.
//
// - Profiles created here are profile-only (loginEnabled: false): they cannot log in.
//   Existing owner accounts keep their login; this module never changes loginEnabled.
// - Agencies and agents get a public page address (slug).
// - An agent can be linked to one agency (agencyId).
// - Delete is a soft delete (deletedAt), refused while the profile still has listings
//   or, for an agency, linked agents.

export class OwnerProfileError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const MAX_TEXT = { name: 80, agencyName: 120, phone: 40, bio: 2000, badge: 40, logo: 1000 };

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isObjectId = (id) => mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);

const islandsOf = (user) =>
  (user.role === RoleType.AGENCY || user.entityType === 'business'
    ? user.business?.operatingLocations
    : user.individual?.operatingLocations) || [];

const refSummary = (ref) => (ref && typeof ref === 'object' && ref._id
  ? { _id: ref._id, name: displayNameOf(ref), slug: ref.slug || null, deleted: !!ref.deletedAt }
  : null);

const toAdmin = (user, counts = {}) => ({
  _id: user._id,
  role: user.role,
  displayName: displayNameOf(user),
  firstName: user.firstName,
  lastName: user.lastName,
  agencyName: user.business?.businessName || '',
  entityType: user.entityType || null,
  email: user.email,
  phone: user.phone || '',
  bio: user.bio || '',
  slug: user.slug || null,
  badge: user.badge || '',
  pricingTier: user.pricingTier || null,
  websiteUrl: user.websiteUrl || '',
  logo: user.logo || '',
  profileImage: user.profileImage || '',
  agency: refSummary(user.agencyId),
  islands: islandsOf(user).map((i) => (i && typeof i === 'object' && i._id ? { _id: i._id, name: i.name } : { _id: i, name: null })),
  loginEnabled: user.loginEnabled !== false,
  accountStatus: user.accountStatus || null,
  listingCount: counts.listings?.get(String(user._id)) || 0,
  agentCount: counts.agents?.get(String(user._id)) || 0,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const ADMIN_POPULATE = [
  { path: 'agencyId', select: 'firstName lastName role entityType business.businessName slug deletedAt' },
  { path: 'individual.operatingLocations', select: 'name' },
  { path: 'business.operatingLocations', select: 'name' },
];

const countMap = async (Model, field, ids, extra = {}) => {
  if (!ids.length) return new Map();
  const rows = await Model.aggregate([
    { $match: { [field]: { $in: ids }, ...extra } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.count]));
};

const countsFor = async (users) => {
  const ids = users.map((u) => u._id);
  const [listings, agents] = await Promise.all([
    countMap(RentalProperty, 'createdBy', ids),
    countMap(User, 'agencyId', ids, { deletedAt: null }),
  ]);
  return { listings, agents };
};

const findProfile = async (id) => {
  if (!isObjectId(id)) throw new OwnerProfileError(404, 'Profile not found');
  const user = await User.findOne({ _id: id, role: { $in: OWNER_ROLES }, deletedAt: null });
  if (!user) throw new OwnerProfileError(404, 'Profile not found');
  return user;
};

const reload = async (id) => {
  const user = await User.findById(id).populate(ADMIN_POPULATE);
  return toAdmin(user, await countsFor([user]));
};


// ── validation ───────────────────────────────────────────────────────────────

const text = (value, field, { required = false, max = MAX_TEXT.name, label = field } = {}) => {
  const result = value === undefined || value === null ? '' : String(value).trim();
  if (required && !result) throw new OwnerProfileError(400, `${label} is required`);
  if (result.length > max) throw new OwnerProfileError(400, `${label} must be at most ${max} characters`);
  return result;
};

const normalizeEmail = (email) => {
  const value = typeof email === 'string' ? email.trim() : '';
  if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new OwnerProfileError(400, 'A valid email is required');
  return value;
};

const assertEmailFree = async (email, exceptId = null) => {
  const filter = { email: { $regex: `^${escapeRegex(email)}$`, $options: 'i' } };
  if (exceptId) filter._id = { $ne: exceptId };
  const existing = await User.findOne(filter).select('deletedAt');
  if (!existing) return;
  throw new OwnerProfileError(409, existing.deletedAt ? 'This email belongs to a deleted account' : 'Email already in use');
};

const validateRole = (role) => {
  if (!isOwnerRole(role)) throw new OwnerProfileError(400, `Type must be one of: ${OWNER_ROLES.join(', ')}`);
  return role;
};

const validateTier = (tier) => {
  if (tier === undefined || tier === null || tier === '') return null;
  if (!PRICING_TIER_VALUES.includes(tier)) {
    throw new OwnerProfileError(400, `Pricing tier must be one of: ${PRICING_TIER_VALUES.join(', ')}`);
  }
  return tier;
};

const validateWebsite = (value) => {
  const url = normalizeWebsiteUrl(value);
  if (url === null) throw new OwnerProfileError(400, 'Website must be a valid http(s) address');
  return url;
};

const validateLogo = (value) => {
  const url = text(value, 'logo', { max: MAX_TEXT.logo, label: 'Logo' });
  if (url && !/^https?:\/\//i.test(url)) throw new OwnerProfileError(400, 'Logo must be an http(s) image address');
  return url;
};

const validateIslands = async (islands) => {
  if (islands === undefined) return undefined;
  const list = Array.isArray(islands) ? islands : [];
  const ids = [...new Set(list.map(String))];
  if (ids.some((id) => !isObjectId(id))) throw new OwnerProfileError(400, 'Unknown island');
  const found = await Island.countDocuments({ _id: { $in: ids } });
  if (found !== ids.length) throw new OwnerProfileError(400, 'Unknown island');
  return ids;
};

const validateAgency = async (agencyId, selfId = null) => {
  if (agencyId === undefined) return undefined;
  if (agencyId === null || agencyId === '') return null;
  if (!isObjectId(agencyId)) throw new OwnerProfileError(400, 'Agency not found');
  if (selfId && String(agencyId) === String(selfId)) throw new OwnerProfileError(400, 'Agency not found');
  const agency = await User.findOne({ _id: agencyId, role: RoleType.AGENCY, deletedAt: null }).select('_id');
  if (!agency) throw new OwnerProfileError(400, 'Agency not found');
  return agency._id;
};

const slugTaken = (exceptId) => async (slug) => {
  const filter = { slug };
  if (exceptId) filter._id = { $ne: exceptId };
  return !!(await User.exists(filter));
};

const validateSlug = async (slug, exceptId) => {
  const value = String(slug || '').trim().toLowerCase();
  if (!value) return '';
  if (value.length > MAX_SLUG_LENGTH || !SLUG_PATTERN.test(value)) {
    throw new OwnerProfileError(400, 'Profile address may contain only lowercase letters, numbers and single dashes');
  }
  if (await slugTaken(exceptId)(value)) throw new OwnerProfileError(409, 'This profile address is already used');
  return value;
};

// Sets role-dependent fields on a profile document after its role / name changed.
const applyIslands = (user, islandIds) => {
  if (islandIds === undefined) return;
  if (user.role === RoleType.AGENCY || user.entityType === 'business') {
    user.set('business.operatingLocations', islandIds);
  } else {
    user.set('individual.operatingLocations', islandIds);
  }
};


// ── queries ──────────────────────────────────────────────────────────────────

export const getOwnerProfileOptionsService = () => ({
  roles: OWNER_ROLES,
  publicProfileRoles: PUBLIC_PROFILE_ROLES,
  pricingTiers: PRICING_TIERS,
});

export const listOwnerProfilesService = async ({
  page = 1, limit = 25, role, search, agencyId, island, pricingTier, status,
} = {}) => {
  const numericPage = Math.max(Number(page) || 1, 1);
  const numericLimit = Math.min(Math.max(Number(limit) || 25, 1), 200);

  const filter = { role: { $in: OWNER_ROLES }, deletedAt: null };
  if (role && isOwnerRole(role)) filter.role = role;
  if (agencyId && isObjectId(agencyId)) filter.agencyId = agencyId;
  if (pricingTier && PRICING_TIER_VALUES.includes(pricingTier)) filter.pricingTier = pricingTier;
  if (status === 'suspended') filter.accountStatus = 'suspended';
  if (status === 'pending_payment') filter.accountStatus = 'pending_payment';
  if (status === 'active') filter.accountStatus = { $nin: ['suspended', 'pending_payment'] };
  const and = [];
  if (search) {
    const regex = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
    and.push({ $or: [{ firstName: regex }, { lastName: regex }, { email: regex }, { 'business.businessName': regex }, { slug: regex }] });
  }
  if (island && isObjectId(island)) {
    and.push({ $or: [{ 'individual.operatingLocations': island }, { 'business.operatingLocations': island }] });
  }
  if (and.length) filter.$and = and;

  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .populate(ADMIN_POPULATE)
      .sort({ createdAt: -1 })
      .skip((numericPage - 1) * numericLimit)
      .limit(numericLimit),
  ]);
  const counts = await countsFor(users);

  return {
    profiles: users.map((u) => toAdmin(u, counts)),
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total),
  };
};

export const getOwnerProfileService = async (id) => {
  const user = await findProfile(id);
  return reload(user._id);
};


// ── changes ──────────────────────────────────────────────────────────────────

export const createOwnerProfileService = async (body = {}) => {
  const role = validateRole(body.role);
  const firstName = text(body.firstName, 'firstName', { required: true, label: 'First name' });
  const lastName = text(body.lastName, 'lastName', { required: true, label: 'Last name' });
  const agencyName = text(body.agencyName, 'agencyName', {
    required: role === RoleType.AGENCY, max: MAX_TEXT.agencyName, label: 'Agency name',
  });
  const email = normalizeEmail(body.email);
  await assertEmailFree(email);

  const islandIds = await validateIslands(body.islands);
  const agencyId = role === RoleType.AGENT ? await validateAgency(body.agencyId) : null;

  const user = new User({
    role,
    firstName,
    lastName,
    email,
    // Profile-only: nobody knows this password and login is disabled.
    password: crypto.randomBytes(32).toString('hex'),
    loginEnabled: false,
    accountStatus: 'active',
    phone: text(body.phone, 'phone', { max: MAX_TEXT.phone, label: 'Phone' }),
    bio: text(body.bio, 'bio', { max: MAX_TEXT.bio, label: 'About' }),
    badge: text(body.badge, 'badge', { max: MAX_TEXT.badge, label: 'Badge' }),
    pricingTier: validateTier(body.pricingTier),
    websiteUrl: validateWebsite(body.websiteUrl),
    logo: validateLogo(body.logo),
    agencyId: agencyId || null,
    entityType: role === RoleType.AGENCY ? 'business' : 'individual',
  });
  if (role === RoleType.AGENCY) user.set('business', { businessName: agencyName, operatingLocations: [] });
  else user.set('individual', { operatingLocations: [] });
  applyIslands(user, islandIds ?? []);

  if (hasPublicProfile(role)) {
    user.slug = body.slug
      ? await validateSlug(body.slug)
      : await uniqueSlug(displayNameOf(user), slugTaken(null));
  }

  await user.save();
  return reload(user._id);
};

export const updateOwnerProfileService = async (id, body = {}) => {
  const user = await findProfile(id);
  const previousRole = user.role;

  if (body.role !== undefined && body.role !== previousRole) {
    validateRole(body.role);
    if (previousRole === RoleType.AGENCY) {
      const agents = await User.countDocuments({ agencyId: user._id, deletedAt: null });
      if (agents) throw new OwnerProfileError(409, `This agency has ${agents} linked agent(s). Unlink them before changing its type.`);
    }
    user.role = body.role;
    if (body.role !== RoleType.AGENT) user.agencyId = null;
    if (body.role === RoleType.AGENCY) {
      // An agency keeps its locations under `business`.
      const locations = islandsOf({ ...user.toObject(), role: previousRole }).map((i) => i._id || i);
      user.entityType = 'business';
      user.set('business.operatingLocations', locations);
    }
  }

  if (body.firstName !== undefined) user.firstName = text(body.firstName, 'firstName', { required: true, label: 'First name' });
  if (body.lastName !== undefined) user.lastName = text(body.lastName, 'lastName', { required: true, label: 'Last name' });
  if (body.agencyName !== undefined || user.role === RoleType.AGENCY) {
    const agencyName = text(body.agencyName ?? user.business?.businessName, 'agencyName', {
      required: user.role === RoleType.AGENCY, max: MAX_TEXT.agencyName, label: 'Agency name',
    });
    if (agencyName || user.business) user.set('business.businessName', agencyName);
  }
  if (body.email !== undefined) {
    const email = normalizeEmail(body.email);
    if (email.toLowerCase() !== String(user.email).toLowerCase()) await assertEmailFree(email, user._id);
    user.email = email;
  }
  if (body.phone !== undefined) user.phone = text(body.phone, 'phone', { max: MAX_TEXT.phone, label: 'Phone' });
  if (body.bio !== undefined) user.bio = text(body.bio, 'bio', { max: MAX_TEXT.bio, label: 'About' });
  if (body.badge !== undefined) user.badge = text(body.badge, 'badge', { max: MAX_TEXT.badge, label: 'Badge' });
  if (body.pricingTier !== undefined) user.pricingTier = validateTier(body.pricingTier);
  if (body.websiteUrl !== undefined) user.websiteUrl = validateWebsite(body.websiteUrl);
  if (body.logo !== undefined) user.logo = validateLogo(body.logo);
  if (body.agencyId !== undefined) {
    if (user.role !== RoleType.AGENT && body.agencyId) throw new OwnerProfileError(400, 'Only agents can be linked to an agency');
    user.agencyId = user.role === RoleType.AGENT ? await validateAgency(body.agencyId, user._id) : null;
  }
  applyIslands(user, await validateIslands(body.islands));

  if (hasPublicProfile(user.role)) {
    if (body.slug !== undefined && body.slug !== user.slug) {
      user.slug = (await validateSlug(body.slug, user._id)) || user.slug;
    }
    if (!user.slug) user.slug = await uniqueSlug(displayNameOf(user), slugTaken(user._id));
  }
  // A landlord keeps an existing slug (harmless, keeps old links stable) but never gets a new one.

  await user.save();
  return reload(user._id);
};

const LOGO_FOLDER = 'owner-logos';
const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
export const MAX_LOGO_BYTES = 5 * 1024 * 1024;

// A logo this platform stored itself (not a link typed in by an admin) can be deleted.
const ownLogoId = (url) => {
  const id = publicIdFromUrl(url);
  return id.startsWith(`local/${LOGO_FOLDER}/`) || id.startsWith(`${LOGO_FOLDER}/`) ? id : '';
};

export const uploadOwnerLogoService = async (id, file) => {
  if (!file) throw new OwnerProfileError(400, 'Choose an image to upload');
  const cleanup = () => fs.promises.unlink(file.path).catch(() => {});
  if (!LOGO_TYPES.includes(file.mimetype)) {
    await cleanup();
    throw new OwnerProfileError(400, 'Logo must be a JPG, PNG, WebP, GIF or SVG image');
  }
  if (file.size > MAX_LOGO_BYTES) {
    await cleanup();
    throw new OwnerProfileError(400, 'Logo must be 5 MB or smaller');
  }
  let user;
  try {
    user = await findProfile(id);
  } catch (error) {
    await cleanup();
    throw error;
  }
  const stored = await storeFile(file.path, {
    folder: LOGO_FOLDER, publicId: `${user._id}-${Date.now()}`, originalName: file.originalname,
  }).catch(() => { throw new OwnerProfileError(502, 'Logo upload failed. Check the file storage settings.'); });

  const previous = user.logo;
  user.logo = stored.url;
  await user.save();
  const oldId = ownLogoId(previous);
  if (oldId) await removeFile(oldId);
  return reload(user._id);
};

export const deleteOwnerProfileService = async (id) => {
  const user = await findProfile(id);

  const listings = await RentalProperty.countDocuments({ createdBy: user._id });
  if (listings) {
    throw new OwnerProfileError(409, `This profile still has ${listings} listing(s). Move them to another owner or delete them first.`);
  }
  if (user.role === RoleType.AGENCY) {
    const agents = await User.countDocuments({ agencyId: user._id, deletedAt: null });
    if (agents) throw new OwnerProfileError(409, `This agency has ${agents} linked agent(s). Unlink them first.`);
  }

  user.deletedAt = new Date();
  await user.save();
  await revokeAllSessions(user._id);
  return { _id: user._id, deleted: true };
};


// ── public (website) ─────────────────────────────────────────────────────────

const PUBLIC_SELECT = 'firstName lastName role entityType business.businessName business.operatingLocations individual.operatingLocations slug badge bio websiteUrl logo profileImage agencyId';
const PUBLIC_VISIBLE = { deletedAt: null, accountStatus: { $ne: 'suspended' }, slug: { $exists: true, $nin: [null, ''] } };

const toPublic = (user, listingCount = 0) => ({
  _id: user._id,
  slug: user.slug,
  role: user.role,
  name: displayNameOf(user),
  badge: user.badge || '',
  bio: user.bio || '',
  websiteUrl: user.websiteUrl || '',
  logo: user.logo || '',
  profileImage: user.profileImage || '',
  islands: islandsOf(user).filter((i) => i && i.name).map((i) => ({ _id: i._id, name: i.name })),
  listingCount,
  agency: user.agencyId && typeof user.agencyId === 'object' && user.agencyId.slug && !user.agencyId.deletedAt
    && user.agencyId.accountStatus !== 'suspended'
    ? { _id: user.agencyId._id, name: displayNameOf(user.agencyId), slug: user.agencyId.slug }
    : null,
});

const PUBLIC_POPULATE = [
  { path: 'agencyId', select: 'firstName lastName role entityType business.businessName slug deletedAt accountStatus' },
  { path: 'individual.operatingLocations', select: 'name' },
  { path: 'business.operatingLocations', select: 'name' },
];

// Owner ids whose listings belong to a profile: an agency's own plus its agents'.
const ownerIdsOf = async (user) => {
  if (user.role !== RoleType.AGENCY) return [user._id];
  const agents = await User.find({ agencyId: user._id, deletedAt: null }).select('_id').lean();
  return [user._id, ...agents.map((a) => a._id)];
};

const activeListingCount = async (user) =>
  RentalProperty.countDocuments({ createdBy: { $in: await ownerIdsOf(user) }, status: 'active' });

export const listPublicProfilesService = async ({ role, search, page = 1, limit = 50 } = {}) => {
  const numericPage = Math.max(Number(page) || 1, 1);
  const numericLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const filter = { ...PUBLIC_VISIBLE, role: { $in: PUBLIC_PROFILE_ROLES } };
  if (role && hasPublicProfile(role)) filter.role = role;
  if (search) {
    const regex = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
    filter.$or = [{ firstName: regex }, { lastName: regex }, { 'business.businessName': regex }];
  }

  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select(PUBLIC_SELECT)
      .populate(PUBLIC_POPULATE)
      .sort({ role: 1, 'business.businessName': 1, firstName: 1, lastName: 1 })
      .skip((numericPage - 1) * numericLimit)
      .limit(numericLimit),
  ]);
  const counts = await Promise.all(users.map(activeListingCount));

  return {
    profiles: users.map((u, i) => toPublic(u, counts[i])),
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total),
  };
};

export const getPublicProfileService = async (slug) => {
  const value = String(slug || '').trim().toLowerCase();
  if (!value || !SLUG_PATTERN.test(value)) throw new OwnerProfileError(404, 'Profile not found');
  const user = await User.findOne({ ...PUBLIC_VISIBLE, slug: value, role: { $in: PUBLIC_PROFILE_ROLES } })
    .select(PUBLIC_SELECT)
    .populate(PUBLIC_POPULATE);
  if (!user) throw new OwnerProfileError(404, 'Profile not found');

  const profile = toPublic(user, await activeListingCount(user));
  if (user.role === RoleType.AGENCY) {
    const agents = await User.find({ ...PUBLIC_VISIBLE, role: RoleType.AGENT, agencyId: user._id })
      .select(PUBLIC_SELECT)
      .sort({ firstName: 1, lastName: 1 });
    const agentCounts = await Promise.all(agents.map(activeListingCount));
    profile.agents = agents.map((a, i) => {
      const agent = toPublic(a, agentCounts[i]);
      delete agent.agency; // always this agency
      return agent;
    });
  }
  return profile;
};

// For the listing `owner` filter: a slug or an id of a landlord / agency / agent.
// Returns the owner ids whose listings match, or null when there is no such profile.
export const resolveOwnerFilterIds = async (owner) => {
  const value = String(owner || '').trim();
  if (!value) return undefined;
  const filter = { role: { $in: OWNER_ROLES }, deletedAt: null };
  if (isObjectId(value)) filter._id = value;
  else if (SLUG_PATTERN.test(value.toLowerCase())) filter.slug = value.toLowerCase();
  else return null;
  const user = await User.findOne(filter).select('_id role');
  if (!user) return null;
  return ownerIdsOf(user);
};

// Minimal owner object for listing responses (cards, property page).
export const ownerSummary = (createdBy) => {
  if (!createdBy || typeof createdBy !== 'object' || !createdBy._id) return null;
  const agency = createdBy.agencyId;
  return {
    _id: createdBy._id,
    role: createdBy.role,
    name: displayNameOf(createdBy),
    slug: hasPublicProfile(createdBy.role) ? createdBy.slug || null : null,
    badge: createdBy.badge || '',
    logo: createdBy.logo || '',
    agency: createdBy.role === RoleType.AGENT && agency && typeof agency === 'object' && agency._id && !agency.deletedAt
      ? { _id: agency._id, name: displayNameOf(agency), slug: agency.slug || null }
      : null,
  };
};

export const OWNER_POPULATE_SELECT = 'firstName lastName email role entityType business.businessName slug badge logo agencyId';
export const OWNER_AGENCY_POPULATE = { path: 'agencyId', select: 'firstName lastName role entityType business.businessName slug deletedAt' };
