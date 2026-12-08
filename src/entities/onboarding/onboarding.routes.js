import express from 'express';
import {
  getOnboarding,
  updateStepContent,
  toggleStep
} from './onboarding.controller.js';

import { adminMiddleware, verifyToken } from '../../core/middlewares/authMiddleware.js';


const router = express.Router();

// Public — frontend uses this to render multi-step form
// Renter / buyer sign-up steps (the ?role= query is ignored: only renters register)
router.get('/', getOnboarding);

// Admin only
router.put('/steps/:stepKey/content', verifyToken, adminMiddleware, updateStepContent);
router.put('/steps/:stepKey/toggle', verifyToken, adminMiddleware, toggleStep);

export default router;
