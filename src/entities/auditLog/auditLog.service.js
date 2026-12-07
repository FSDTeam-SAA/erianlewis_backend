import mongoose from 'mongoose';
import AuditLog, { AUDIT_CRUD_ACTIONS, AUDIT_LEGACY_ACTIONS, AUDIT_ENTITY_TYPES } from './auditLog.model.js';
import RentalProperty from '../rentalProperty/rentalProperty.model.js';
import User from '../auth/auth.model.js';
import { createPaginationInfo } from '../../lib/pagination.js';
import { ADMIN_ROLES } from '../../lib/types.js';

const MAX_LIMIT = 100;
const isObjectId = (v) => mongoose.Types.ObjectId.isValid(v) && String(new mongoose.Types.ObjectId(v)) === String(v);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 'YYYY-MM-DD' (start of day) or any date string → Date, or null when invalid
const parseDate = (value, endOfDay = false) => {
  if (!value) return null;
  const isDayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(isDayOnly ? `${value}T00:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) return null;
  if (isDayOnly && endOfDay) date.setUTCDate(date.getUTCDate() + 1); // exclusive upper bound
  return date;
};

/**
 * Activity log list (super admin).
 * Filters: actorId, action, entityType, entityId, from, to (YYYY-MM-DD, inclusive),
 * search (entity label / summary / actor email), island (legacy), page, limit.
 */
export const getAuditLogsService = async ({
  page = 1, limit = 50, entityType, action, island, actorId, entityId, from, to, search,
}) => {
  const numericPage  = Math.max(Number(page) || 1, 1);
  const numericLimit = Math.min(Math.max(Number(limit) || 50, 1), MAX_LIMIT);

  const filter = {};
  if (entityType && entityType !== 'all') filter['entity.type'] = String(entityType);
  if (action     && action !== 'all')     filter.action         = String(action);

  if (actorId && actorId !== 'all') {
    if (!isObjectId(actorId)) throw new Error('Invalid actorId');
    filter['actor.userId'] = new mongoose.Types.ObjectId(actorId);
  }

  if (entityId) {
    if (!isObjectId(entityId)) throw new Error('Invalid entityId');
    filter['entity.id'] = new mongoose.Types.ObjectId(entityId);
  }

  const fromDate = parseDate(from);
  const toDate = parseDate(to, true);
  if (from && !fromDate) throw new Error('Invalid from date');
  if (to && !toDate) throw new Error('Invalid to date');
  if (fromDate || toDate) {
    filter.createdAt = {};
    if (fromDate) filter.createdAt.$gte = fromDate;
    if (toDate) filter.createdAt[/^\d{4}-\d{2}-\d{2}$/.test(to) ? '$lt' : '$lte'] = toDate;
  }

  if (search) {
    const re = new RegExp(escapeRegex(String(search).slice(0, 100)), 'i');
    filter.$or = [{ 'entity.label': re }, { summary: re }, { 'actor.email': re }, { 'actor.name': re }];
  }

  // island filter — find properties on that island, then filter logs by those entity IDs
  if (island) {
    const properties = await RentalProperty.find({ 'address.island': island }).select('_id');
    filter['entity.id'] = { $in: properties.map((p) => p._id) };
  }

  const total = await AuditLog.countDocuments(filter);

  const logs = await AuditLog.find(filter)
    .populate('actor.userId', 'firstName lastName email role')
    .sort({ createdAt: -1, _id: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  return { logs, paginationInfo: createPaginationInfo(numericPage, numericLimit, total) };
};


export const getAuditLogByIdService = async (id) => {
  if (!isObjectId(id)) throw new Error('Audit log not found');
  const log = await AuditLog.findById(id).populate('actor.userId', 'firstName lastName email role');
  if (!log) throw new Error('Audit log not found');
  return log;
};


/**
 * Options for the activity log filters: every admin account (including
 * deactivated and deleted ones, so their past actions stay filterable),
 * plus the action and entity type values.
 */
export const getAuditLogFiltersService = async () => {
  const admins = await User.find({ role: { $in: ADMIN_ROLES } })
    .select('firstName lastName email role deletedAt')
    .sort({ firstName: 1, lastName: 1 })
    .lean();

  // accounts that appear in the log but are no longer admins (e.g. role changed)
  const loggedActorIds = await AuditLog.distinct('actor.userId', { 'actor.userId': { $ne: null } });
  const known = new Set(admins.map((a) => String(a._id)));
  const missing = loggedActorIds.filter((id) => !known.has(String(id)));
  const others = missing.length
    ? await User.find({ _id: { $in: missing } }).select('firstName lastName email role deletedAt').lean()
    : [];

  const toActor = (u) => ({
    _id: u._id,
    name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
    email: u.email,
    role: u.role,
    deleted: !!u.deletedAt,
  });

  return {
    actors: [...admins, ...others].map(toActor),
    actions: [...AUDIT_CRUD_ACTIONS, ...AUDIT_LEGACY_ACTIONS],
    entityTypes: [...AUDIT_ENTITY_TYPES],
  };
};
