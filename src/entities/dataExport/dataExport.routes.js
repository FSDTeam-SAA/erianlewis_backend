import express from 'express';
import { verifyToken, adminMiddleware, superAdminMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  exportAccounts,
  exportListings,
  exportRevenue,
  exportAuditLogs,
  getRecentExports,
} from './dataExport.controller.js';

const router = express.Router();

// All admin only
router.get('/accounts',   verifyToken, adminMiddleware, exportAccounts);
router.get('/listings',   verifyToken, adminMiddleware, exportListings);
router.get('/revenue',    verifyToken, adminMiddleware, exportRevenue);
// The activity log is visible to the super admin only
router.get('/audit-logs', verifyToken, superAdminMiddleware, exportAuditLogs);
router.get('/recent',     verifyToken, adminMiddleware, getRecentExports);

export default router;