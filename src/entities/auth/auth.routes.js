import express from 'express';
import {
  registerUser,
  confirmPayment,
  loginUser,
  refreshAccessToken,
  forgetPassword,
  verifyCode,
  resetPassword,
  changePassword,
  logoutUser,
  googleCallback,
  completeGoogleRegister,
} from './auth.controller.js';
import { verifyToken } from '../../core/middlewares/authMiddleware.js';
import passport from 'passport';

const router = express.Router();

router.post('/register',             registerUser);

// ── Google OAuth ────────────────────────────────────────────────────────────
router.get(
  '/google',
  passport.authenticate('google', { scope: ['profile', 'email'], session: false })
);

router.get(
  '/google/callback',
  passport.authenticate('google', { session: false, failureRedirect: '/login' }),
  googleCallback        // controller below
);

// ── Complete Google registration (role/plan step) ───────────────────────────
router.post('/register/complete-google', completeGoogleRegister);


router.post('/confirm-payment',      confirmPayment);
router.post('/login',                loginUser);
router.post('/refresh-access-token', refreshAccessToken);
router.post('/forget-password',      forgetPassword);
router.post('/verify-code',          verifyCode);
router.post('/reset-password',       resetPassword);
router.post('/change-password',      verifyToken, changePassword);
router.post('/logout',               verifyToken, logoutUser);

export default router;