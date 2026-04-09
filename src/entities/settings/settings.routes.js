import express from 'express';
import { verifyToken, adminMiddleware } from '../../core/middlewares/authMiddleware.js';
import { multerUpload } from '../../core/middlewares/multer.js';
import {
  getSettings,
  saveSettings,
  getSettingsSection,
  updateSettingsSection,
  deleteSettingsSection,
} from './settings.controller.js';

const router = express.Router();

const pdfUpload = multerUpload([
  { name: 'termsOfServicePdf',       maxCount: 1 },
  { name: 'privacyPolicyPdf',        maxCount: 1 },
  { name: 'licensingInformationPdf', maxCount: 1 },
]);

// ─── Full document ────────────────────────────────────────────────────────────
router.get('/',  verifyToken, adminMiddleware, getSettings);
router.post('/', verifyToken, adminMiddleware, pdfUpload, saveSettings);

// ─── Single section ───────────────────────────────────────────────────────────
router.get('/:section',    verifyToken, adminMiddleware, getSettingsSection);
router.put('/:section',    verifyToken, adminMiddleware, pdfUpload, updateSettingsSection);
router.delete('/:section', verifyToken, adminMiddleware, deleteSettingsSection);

export default router;