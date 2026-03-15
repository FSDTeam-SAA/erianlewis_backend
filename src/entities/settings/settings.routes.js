import express from 'express';
import { verifyToken, adminMiddleware } from '../../core/middlewares/authMiddleware.js';
import { multerUpload } from '../../core/middlewares/multer.js';
import { getSettings, saveSettings } from './settings.controller.js';

const router = express.Router();

router.get('/',  verifyToken, adminMiddleware, getSettings);
router.post('/', verifyToken, adminMiddleware, multerUpload([
  { name: 'termsOfServicePdf',      maxCount: 1 },
  { name: 'privacyPolicyPdf',       maxCount: 1 },
  { name: 'licensingInformationPdf',maxCount: 1 },
]), saveSettings);

export default router;