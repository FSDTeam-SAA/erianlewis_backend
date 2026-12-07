import AuditLog from './auditLog.model.js';
import { getRequestContext } from '../../lib/requestContext.js';

/**
 * Record an admin action that is not a plain create/update/delete of a
 * tracked model (those are recorded automatically by auditLog.plugin.js).
 *
 * The acting admin and the request IP are taken from the request context when
 * available, so callers cannot record a wrong role or identity.
 *
 * Example:
 *   await createAuditLog({
 *     action:  'data_export',
 *     entity:  { type: 'platform_config', label: 'Accounts export' },
 *     details: { rows: 120 },
 *   });
 */
export const createAuditLog = async ({ actor = {}, action, entity, details = {}, summary, before, after, changedFields }) => {
  try {
    const ctx = getRequestContext();
    const ctxActor = ctx?.actor;

    await AuditLog.create({
      actor: {
        userId: ctxActor?.userId ?? actor.userId ?? null,
        email:  ctxActor?.email  ?? actor.email  ?? 'system',
        name:   ctxActor?.name   ?? actor.name   ?? '',
        role:   ctxActor?.role   ?? actor.role   ?? 'system',
      },
      action,
      entity,
      details,
      summary,
      before,
      after,
      changedFields,
      ip:        ctx?.ip ?? null,
      userAgent: ctx?.userAgent ?? null,
    });
  } catch (err) {
    // never block main flow if audit log fails
    console.error('Audit log error:', err.message);
  }
};
