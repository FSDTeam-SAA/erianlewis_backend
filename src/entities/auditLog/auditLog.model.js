import mongoose from 'mongoose';

// Generic actions recorded automatically by the audit plugin (auditLog.plugin.js)
export const AUDIT_CRUD_ACTIONS = Object.freeze(['create', 'update', 'delete']);

// Older, action-specific values. Kept so existing log records stay valid and are
// still used by modules that log through createAuditLog().
export const AUDIT_LEGACY_ACTIONS = Object.freeze([
  'account_suspended',
  'account_activated',
  'account_deleted',
  'listing_disabled',
  'listing_enabled',
  'listing_deleted',
  'security_flag_created',
  'security_flag_resolved',
  'config_updated',
  'legal_documents_updated',
  'data_export',
  'plan_created',
  'plan_updated',
  'plan_deleted',
  'island_created',
  'island_updated',
  'island_deleted',
  'review_hidden',
  'review_visible',
  'inquiry_deleted',
]);

export const AUDIT_ENTITY_TYPES = Object.freeze([
  // accounts, by role of the affected account
  'user', 'landlord', 'agency', 'agent', 'admin',
  'property',
  'platform_config', 'security_flag', 'legal_documents', 'plan', 'island', 'category', 'review', 'inquiry',
  'viewing_request',
]);

const AuditLogSchema = new mongoose.Schema({
  // who did the action
  actor: {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    email:  { type: String, default: 'system' },
    // stored at write time so the log still reads correctly after the admin is renamed or deleted
    name:   { type: String, default: '' },
    role:   { type: String, default: 'ADMIN' },
  },

  // what action was performed
  action: {
    type: String,
    required: true,
    enum: [...AUDIT_CRUD_ACTIONS, ...AUDIT_LEGACY_ACTIONS],
  },

  // what entity was affected
  entity: {
    type:  { type: String, enum: AUDIT_ENTITY_TYPES },
    id:    { type: mongoose.Schema.Types.ObjectId, default: null },
    label: { type: String, default: '' }, // e.g. user email, property title
  },

  // short human-readable description, e.g. "Updated accountStatus, phone"
  summary: { type: String, default: '' },

  // field-level changes. For updates: only the changed fields (dot paths).
  // For creates: the new record (after). For deletes: the removed record (before).
  changedFields: { type: [String], default: undefined },
  before:        { type: mongoose.Schema.Types.Mixed, default: undefined },
  after:         { type: mongoose.Schema.Types.Mixed, default: undefined },

  // details / changes (older records and helper-based logs)
  details: { type: mongoose.Schema.Types.Mixed, default: {} },

  // request origin
  ip:        { type: String, default: null },
  userAgent: { type: String, default: null },

}, { timestamps: true });

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ 'actor.userId': 1, createdAt: -1 });
AuditLogSchema.index({ 'entity.type': 1, createdAt: -1 });
AuditLogSchema.index({ 'entity.id': 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });

const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);
export default AuditLog;
