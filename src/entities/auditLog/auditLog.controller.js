import { generateResponse } from '../../lib/responseFormate.js';
import { getAuditLogsService, getAuditLogByIdService, getAuditLogFiltersService } from './auditLog.service.js';

const BAD_REQUEST = ['Invalid actorId', 'Invalid entityId', 'Invalid from date', 'Invalid to date'];

export const getAuditLogs = async (req, res, next) => {
  try {
    const { page, limit, entityType, action, island, actorId, entityId, from, to, search } = req.query;
    const data = await getAuditLogsService({ page, limit, entityType, action, island, actorId, entityId, from, to, search });
    return generateResponse(res, 200, true, 'Audit logs fetched', data);
  } catch (error) {
    if (BAD_REQUEST.includes(error.message)) return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};

export const getAuditLogFilters = async (req, res, next) => {
  try {
    const data = await getAuditLogFiltersService();
    return generateResponse(res, 200, true, 'Audit log filters fetched', data);
  } catch (error) { next(error); }
};

export const getAuditLogById = async (req, res, next) => {
  try {
    const data = await getAuditLogByIdService(req.params.id);
    return generateResponse(res, 200, true, 'Audit log fetched', data);
  } catch (error) {
    if (error.message === 'Audit log not found') return generateResponse(res, 404, false, error.message, null);
    next(error);
  }
};
