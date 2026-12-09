import jwt from 'jsonwebtoken';
import { clientUrl, accessTokenSecrete } from '../../core/config/config.js';
import { generateResponse } from '../../lib/responseFormate.js';
import { isAdminRole, isLoginBlockedRole, OWNER_LOGIN_DISABLED_MESSAGE } from '../../lib/types.js';
import { createSession, revokeSession } from '../../lib/session.js';
import {
  registerUserService,
  RENTER_ONLY_MESSAGE,
  loginUserService,
  refreshAccessTokenService,
  forgetPasswordService,
  verifyCodeService,
  resetPasswordService,
  changePasswordService,
  completeGoogleRegisterService,
} from './auth.service.js';


const CLIENT_ERRORS = [
  'First name and last name are required',
  'Email and password are required',
  'Passwords do not match',
  'User already registered',
  'Invalid or expired session. Please sign in with Google again.',
  'Invalid token purpose',
  'Registration already completed',
];


export const registerUser = async (req, res, next) => {
  try {
    const data = await registerUserService(req.body);
    return generateResponse(res, 201, true, 'Registered successfully', data);
  } catch (error) {
    if (error.message === RENTER_ONLY_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (CLIENT_ERRORS.includes(error.message)) {
      return generateResponse(res, 400, false, error.message, null);
    }
    next(error);
  }
};


// ── Google callback ─────────────────────────────────────────────────────────
export const googleCallback = async (req, res, next) => {
  const { user, isNew } = req.user; // set by passport strategy

  if (!isNew) {
    // Landlords, agencies and agents never sign in (client decision, Dec 8).
    if (isLoginBlockedRole(user.role)) {
      const target = new URL('/sign-in', clientUrl);
      target.searchParams.set('ownerLogin', 'disabled');
      return res.redirect(target.toString());
    }

    // Google sign-in is only for accounts that may log in on the website:
    // never admins, deleted or profile-only accounts, suspended or unpaid accounts.
    const blocked =
      isAdminRole(user.role) ||
      user.deletedAt ||
      user.loginEnabled === false ||
      ['suspended', 'pending_payment'].includes(user.accountStatus);

    if (blocked) {
      const target = new URL('/sign-in', clientUrl);
      target.searchParams.set('googleError', '1');
      return res.redirect(target.toString());
    }

    try {
      // Existing user — new session, redirect to dashboard
      const { accessToken } = await createSession(user);
      return res.redirect(`${clientUrl}/auth/google/success?token=${accessToken}&isNew=false`);
    } catch (error) {
      return next(error);
    }
  }

  // New user — issue a short-lived TEMP token for the role/plan step
  const tempToken = jwt.sign(
    { _id: user._id, purpose: 'complete-registration' },
    accessTokenSecrete,
    { expiresIn: '30m' }
  );

  return res.redirect(`${clientUrl}/register/complete?tempToken=${tempToken}`);
};


// ── Complete Google registration ────────────────────────────────────────────
export const completeGoogleRegister = async (req, res, next) => {
  try {
    const data = await completeGoogleRegisterService(req.body);
    return generateResponse(res, 200, true, 'Registration completed', data);
  } catch (error) {
    if (error.message === RENTER_ONLY_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (CLIENT_ERRORS.includes(error.message))
      return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};


export const loginUser = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const data = await loginUserService({ email, password });
    return generateResponse(res, 200, true, 'Login successful', data);
  } catch (error) {
    if (error.message === OWNER_LOGIN_DISABLED_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (error.message === 'Email and password are required') return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'User not found')                  return generateResponse(res, 404, false, error.message, null);
    if (error.message === 'Invalid password')                return generateResponse(res, 400, false, error.message, null);
    if (error.message.includes('not active yet'))            return generateResponse(res, 403, false, error.message, null);
    if (error.message.includes('suspended'))                 return generateResponse(res, 403, false, error.message, null);
    next(error);
  }
};


export const refreshAccessToken = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    const tokens = await refreshAccessTokenService(refreshToken);
    return generateResponse(res, 200, true, 'Token refreshed', tokens);
  } catch (error) {
    if (error.message === OWNER_LOGIN_DISABLED_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (error.message === 'No refresh token provided') return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Invalid refresh token')     return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};


export const forgetPassword = async (req, res, next) => {
  try {
    await forgetPasswordService(req.body.email);
    return generateResponse(res, 200, true, 'Verification code sent to your email', null);
  } catch (error) {
    if (error.message === OWNER_LOGIN_DISABLED_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (error.message === 'Email is required') return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Invalid email')     return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};


export const verifyCode = async (req, res, next) => {
  try {
    const { otp, email } = req.body;
    const data = await verifyCodeService({ otp, email });
    return generateResponse(res, 200, true, 'Verification successful', data);
  } catch (error) {
    if (error.message === OWNER_LOGIN_DISABLED_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (error.message === 'Email and otp are required') return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Invalid email')              return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Otp not found')              return generateResponse(res, 404, false, error.message, null);
    if (error.message === 'Invalid or expired otp')     return generateResponse(res, 403, false, error.message, null);
    next(error);
  }
};




export const resetPassword = async (req, res, next) => {
  try {
    const { email, newPassword } = req.body;
    await resetPasswordService({ email, newPassword });
    return generateResponse(res, 200, true, 'Password reset successfully', null);
  } catch (error) {
    if (error.message === OWNER_LOGIN_DISABLED_MESSAGE) return generateResponse(res, 403, false, error.message, null);
    if (error.message === 'Email and new password are required') return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Invalid email')                       return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'otp not cleared')                     return generateResponse(res, 403, false, error.message, null);
    if (error.message === 'Reset session expired')               return generateResponse(res, 403, false, error.message, null);
    next(error);
  }
};


export const changePassword = async (req, res, next) => {
  try {
    const { oldPassword, newPassword } = req.body;
    await changePasswordService({ userId: req.user._id, oldPassword, newPassword });
    return generateResponse(res, 200, true, 'Password changed successfully', null);
  } catch (error) {
    if (error.message === 'Invalid old password') return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'New password must be different from old password') return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};


export const logoutUser = async (req, res, next) => {
  try {
    // Ends only this device's session; other logged-in sessions are unaffected.
    await revokeSession(req.user._id, req.sessionId);
    return generateResponse(res, 200, true, 'Logged out successfully', null);
  } catch (error) {
    next(error);
  }
};
