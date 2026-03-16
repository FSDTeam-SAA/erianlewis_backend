import express from 'express';
import { verifyToken, adminMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  getOnboarding,
  updateStepConfig,
  updateStepContent,
  updatePreviewRole,
  resetOnboarding,
} from './onboarding.controller.js';

const router = express.Router();

// Public — frontend reads this during registration
router.get('/', getOnboarding);

// Admin only
router.put('/steps/:stepKey/config',   verifyToken, adminMiddleware, updateStepConfig);
router.put('/steps/:stepKey/content',  verifyToken, adminMiddleware, updateStepContent);
router.put('/preview-role',            verifyToken, adminMiddleware, updatePreviewRole);
router.post('/reset',                  verifyToken, adminMiddleware, resetOnboarding);

export default router;