import express from 'express';
import { verifyToken, superAdminMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  listAdmins,
  getAdmin,
  createAdmin,
  updateAdmin,
  deactivateAdmin,
  activateAdmin,
  resetAdminPassword,
  deleteAdmin,
} from './adminAccount.controller.js';

const router = express.Router();

// Admin team management — super admin only
router.use(verifyToken, superAdminMiddleware);

router.get('/',                   listAdmins);
router.post('/',                  createAdmin);
router.get('/:id',                getAdmin);
router.put('/:id',                updateAdmin);
router.put('/:id/deactivate',     deactivateAdmin);
router.put('/:id/activate',       activateAdmin);
router.put('/:id/reset-password', resetAdminPassword);
router.delete('/:id',             deleteAdmin);

export default router;
