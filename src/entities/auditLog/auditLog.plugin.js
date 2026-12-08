import mongoose from 'mongoose';
import AuditLog from './auditLog.model.js';
import { getRequestContext } from '../../lib/requestContext.js';
import { isAdminRole } from '../../lib/types.js';

/**
 * Activity log plugin — records every create / update / delete that an admin
 * makes on a model, centrally, so services and controllers do not have to.
 *
 *   schema.plugin(auditPlugin, {
 *     entityType: (doc) => 'property',          // or a function of the document
 *     label:      (doc) => doc.title,           // human-readable name
 *     ignore:     ['views'],                    // fields never logged
 *     redact:     ['password'],                 // logged as changed, value hidden
 *     maxValueLength: 2000,                       // longer text is stored shortened
 *     softDeleteField: 'deletedAt',               // setting it is logged as a delete
 *   });
 *
 * Only actions by an authenticated ADMIN / SUPER_ADMIN (from the request
 * context) are recorded. Covers: doc.save(), create(), insertMany(),
 * findOneAndUpdate / findByIdAndUpdate, updateOne, updateMany,
 * findOneAndDelete / findByIdAndDelete, deleteOne, deleteMany, doc.deleteOne().
 */

const REDACTED = '[redacted]';
const ALWAYS_IGNORED = ['_id', '__v', 'createdAt', 'updatedAt'];
const MAX_DOCS_PER_QUERY = 1000;
const DEFAULT_MAX_VALUE_LENGTH = 2000;

// ── value helpers ───────────────────────────────────────────────────────────

const isPlainObject = (v) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  !(v instanceof Date) &&
  !(v instanceof mongoose.Types.ObjectId) &&
  !Buffer.isBuffer(v) &&
  v._bsontype === undefined;

// JSON-safe copy (ObjectId → string, Date → ISO string)
const toPlain = (value) => JSON.parse(JSON.stringify(value ?? null));

// { a: { b: 1 }, c: [1] } → { 'a.b': 1, c: [1] }  (arrays are compared as a whole)
const flatten = (obj, prefix = '', out = {}) => {
  for (const [key, value] of Object.entries(obj || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value) && Object.keys(value).length > 0) flatten(value, path, out);
    else out[path] = value;
  }
  return out;
};

// Long text (e.g. legal documents) is compared in full but stored shortened,
// so one entry cannot grow past MongoDB's document size limit.
const shorten = (value, max) => {
  if (typeof value === 'string' && value.length > max) {
    return `${value.slice(0, max)}… [${value.length} characters, shortened]`;
  }
  if (Array.isArray(value)) {
    const json = JSON.stringify(value);
    if (json.length > max) return `${json.slice(0, max)}… [list shortened]`;
  }
  return value;
};
const shortenAll = (obj, max) =>
  obj ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, shorten(v, max)])) : obj;

const matchesPath = (path, list) => list.some((p) => path === p || path.startsWith(`${p}.`));

// Removes ignored fields and hides redacted values in a (nested) snapshot.
const cleanSnapshot = (doc, { ignore, redact }) => {
  const flat = flatten(toPlain(doc));
  const out = {};
  for (const [path, value] of Object.entries(flat)) {
    if (matchesPath(path, ignore)) continue;
    out[path] = matchesPath(path, redact) ? REDACTED : value;
  }
  return out;
};

// Field-level difference between two snapshots (already cleaned).
const diffSnapshots = (before, after, { redact }) => {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changedFields = [];
  const b = {};
  const a = {};
  for (const path of paths) {
    const oldValue = before[path] ?? null;
    const newValue = after[path] ?? null;
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    changedFields.push(path);
    b[path] = matchesPath(path, redact) ? REDACTED : oldValue;
    a[path] = matchesPath(path, redact) ? REDACTED : newValue;
  }
  changedFields.sort();
  return { changedFields, before: b, after: a };
};

// Redacted fields are hidden in snapshots, so detect their changes separately.
const changedRedactedFields = (rawBefore, rawAfter, redact) =>
  redact.filter((field) => {
    const get = (o) => field.split('.').reduce((acc, k) => (acc == null ? acc : acc[k]), o);
    return JSON.stringify(toPlain(get(rawBefore))) !== JSON.stringify(toPlain(get(rawAfter)));
  });

// ── context ─────────────────────────────────────────────────────────────────

const getAdminContext = () => {
  const ctx = getRequestContext();
  if (!ctx?.actor || !isAdminRole(ctx.actor.role)) return null;
  return ctx;
};

const summarize = (action, changedFields) => {
  if (action === 'create') return 'Created';
  if (action === 'delete') return 'Deleted';
  const shown = changedFields.slice(0, 6).join(', ');
  const more = changedFields.length > 6 ? ` and ${changedFields.length - 6} more` : '';
  return `Updated ${shown}${more}`;
};

// ── plugin ──────────────────────────────────────────────────────────────────

export default function auditPlugin(schema, options = {}) {
  const config = {
    entityType: options.entityType,
    label: options.label || ((doc) => String(doc?._id ?? '')),
    ignore: [...ALWAYS_IGNORED, ...(options.ignore || [])],
    redact: options.redact || [],
    maxValueLength: options.maxValueLength || DEFAULT_MAX_VALUE_LENGTH,
    softDeleteField: options.softDeleteField || null,
  };

  const resolveType = (doc) =>
    typeof config.entityType === 'function' ? config.entityType(doc) : config.entityType;

  const write = async (ctx, action, rawDoc, extra) => {
    try {
      await AuditLog.create({
        actor: {
          userId: ctx.actor.userId,
          email: ctx.actor.email,
          name: ctx.actor.name || '',
          role: ctx.actor.role,
        },
        action,
        entity: {
          type: resolveType(rawDoc),
          id: rawDoc?._id ?? null,
          label: String(config.label(rawDoc) ?? '').slice(0, 200),
        },
        summary: extra.summary || summarize(action, extra.changedFields || []),
        changedFields: extra.changedFields,
        before: shortenAll(extra.before, config.maxValueLength),
        after: shortenAll(extra.after, config.maxValueLength),
        ip: ctx.ip,
        userAgent: ctx.userAgent ? String(ctx.userAgent).slice(0, 300) : null,
      });
    } catch (err) {
      // never block the main flow if the activity log fails
      console.error('[ActivityLog] failed to record entry:', err.message);
    }
  };

  const logCreate = (ctx, doc) =>
    write(ctx, 'create', doc, { after: cleanSnapshot(doc, config) });

  const logDelete = (ctx, doc) =>
    write(ctx, 'delete', doc, { before: cleanSnapshot(doc, config) });

  const logUpdate = async (ctx, rawBefore, rawAfter) => {
    if (!rawBefore || !rawAfter) return;
    const diff = diffSnapshots(cleanSnapshot(rawBefore, config), cleanSnapshot(rawAfter, config), config);
    for (const field of changedRedactedFields(rawBefore, rawAfter, config.redact)) {
      if (!diff.changedFields.includes(field)) {
        diff.changedFields.push(field);
        diff.before[field] = REDACTED;
        diff.after[field] = REDACTED;
      }
    }
    if (diff.changedFields.length === 0) return; // only ignored fields changed (e.g. views, sessions)

    // Setting the soft-delete field is recorded as a delete (the record itself is kept).
    const sd = config.softDeleteField;
    if (sd && diff.changedFields.includes(sd)) {
      if (diff.before[sd] == null && diff.after[sd] != null) {
        return write(ctx, 'delete', rawAfter, { ...diff, summary: 'Deleted (record kept, can be restored)' });
      }
      if (diff.before[sd] != null && diff.after[sd] == null) {
        return write(ctx, 'update', rawAfter, { ...diff, summary: 'Restored' });
      }
    }
    await write(ctx, 'update', rawAfter, diff);
  };

  // Fetch the raw stored documents a query is about to touch (all fields, incl. select:false ones).
  // Ids are resolved through mongoose first so the filter is cast (string ids → ObjectId).
  const fetchRaw = async (model, filter, single) => {
    const query = model.find(filter).select("_id").lean();
    const matches = await query.limit(single ? 1 : MAX_DOCS_PER_QUERY);
    if (matches.length === 0) return [];
    return model.collection.find({ _id: { $in: matches.map((d) => d._id) } }).toArray();
  };

  // ── document save / create ────────────────────────────────────────────────
  schema.pre('save', async function () {
    const ctx = getAdminContext();
    if (!ctx) return;
    this.$locals.auditCtx = ctx;
    this.$locals.auditWasNew = this.isNew;
    if (!this.isNew) {
      this.$locals.auditBefore = await this.constructor.collection.findOne({ _id: this._id });
    }
  });

  schema.post('save', async function () {
    const ctx = this.$locals.auditCtx;
    if (!ctx) return;
    const wasNew = this.$locals.auditWasNew;
    const before = this.$locals.auditBefore;
    delete this.$locals.auditCtx;
    delete this.$locals.auditWasNew;
    delete this.$locals.auditBefore;

    const raw = await this.constructor.collection.findOne({ _id: this._id });
    if (wasNew) await logCreate(ctx, raw || this.toObject());
    else await logUpdate(ctx, before, raw);
  });

  schema.post('insertMany', async function (docs) {
    const ctx = getAdminContext();
    if (!ctx) return;
    for (const doc of [].concat(docs || [])) await logCreate(ctx, doc.toObject ? doc.toObject() : doc);
  });

  // ── query updates ─────────────────────────────────────────────────────────
  const UPDATE_OPS = ['findOneAndUpdate', 'updateOne', 'updateMany', 'findOneAndReplace', 'replaceOne'];

  schema.pre(UPDATE_OPS, { query: true, document: false }, async function () {
    const ctx = getAdminContext();
    if (!ctx) return;
    const single = this.op !== 'updateMany';
    this._auditCtx = ctx;
    this._auditBefore = await fetchRaw(this.model, this.getFilter(), single);
  });

  schema.post(UPDATE_OPS, { query: true, document: false }, async function () {
    const ctx = this._auditCtx;
    const beforeDocs = this._auditBefore || [];
    if (!ctx || beforeDocs.length === 0) return;
    const ids = beforeDocs.map((d) => d._id);
    const afterDocs = await this.model.collection.find({ _id: { $in: ids } }).toArray();
    const afterById = new Map(afterDocs.map((d) => [String(d._id), d]));
    for (const before of beforeDocs) {
      await logUpdate(ctx, before, afterById.get(String(before._id)));
    }
  });

  // ── query deletes ─────────────────────────────────────────────────────────
  const DELETE_OPS = ['findOneAndDelete', 'findOneAndRemove', 'deleteOne', 'deleteMany'];

  schema.pre(DELETE_OPS, { query: true, document: false }, async function () {
    const ctx = getAdminContext();
    if (!ctx) return;
    this._auditCtx = ctx;
    this._auditBefore = await fetchRaw(this.model, this.getFilter(), this.op !== 'deleteMany');
  });

  schema.post(DELETE_OPS, { query: true, document: false }, async function () {
    const ctx = this._auditCtx;
    const beforeDocs = this._auditBefore || [];
    if (!ctx || beforeDocs.length === 0) return;
    const ids = beforeDocs.map((d) => d._id);
    const stillThere = await this.model.collection.find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray();
    const remaining = new Set(stillThere.map((d) => String(d._id)));
    for (const doc of beforeDocs) {
      if (!remaining.has(String(doc._id))) await logDelete(ctx, doc);
    }
  });

  // doc.deleteOne()
  schema.pre('deleteOne', { document: true, query: false }, async function () {
    const ctx = getAdminContext();
    if (!ctx) return;
    this.$locals.auditCtx = ctx;
    this.$locals.auditBefore = await this.constructor.collection.findOne({ _id: this._id });
  });

  schema.post('deleteOne', { document: true, query: false }, async function () {
    const ctx = this.$locals.auditCtx;
    const before = this.$locals.auditBefore;
    if (!ctx || !before) return;
    await logDelete(ctx, before);
  });
}

// exported for tests
export const __test__ = { flatten, cleanSnapshot, diffSnapshots };
