import express from 'express';
import { verifyToken, superAdminMiddleware } from '../../core/middlewares/authMiddleware.js';
import { getAuditLogs, getAuditLogById, getAuditLogFilters } from './auditLog.controller.js';

const router = express.Router();

// Activity log — super admin only
router.get('/',        verifyToken, superAdminMiddleware, getAuditLogs);
router.get('/filters', verifyToken, superAdminMiddleware, getAuditLogFilters);
router.get('/:id',     verifyToken, superAdminMiddleware, getAuditLogById);

export default router;
