import User from './auth.model.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { emailExpires, accessTokenSecrete } from '../../core/config/config.js';
import sendEmail from '../../lib/sendEmail.js';
import verificationCodeTemplate from '../../lib/emailTemplates.js';
import RoleType, { isLoginBlockedRole, OWNER_LOGIN_DISABLED_MESSAGE } from '../../lib/types.js';
import { createSession, rotateSession, revokeAllSessions } from '../../lib/session.js';

// Only renters / buyers can register on the website. Landlord, agency and agent
// profiles are created by admins in the admin dashboard; there is no payment on
// the platform.
export const RENTER_ONLY_MESSAGE =
  'Only renter / buyer accounts can be registered. Landlords, agencies and agents are added by the Alora team.';

const assertRenterRole = (role) => {
  if (role !== undefined && role !== null && role !== '' && role !== RoleType.USER) {
    throw new Error(RENTER_ONLY_MESSAGE);
  }
};

const sendVerificationOtpEmail = async ({ to, otp, subject }) => {
  await sendEmail({
    to,
    subject,
    html: verificationCodeTemplate(otp),
  });
};


// ── registerUserService — renters / buyers only ─────────────────────────────
export const registerUserService = async (payload) => {
  const { firstName, lastName, phone, email, password, confirmPassword, role } = payload;

  assertRenterRole(role);
  if (!firstName || !lastName) throw new Error('First name and last name are required');
  if (!email || !password)     throw new Error('Email and password are required');
  if (password !== confirmPassword) throw new Error('Passwords do not match');

  const existingUser = await User.findOne({ email });
  if (existingUser) throw new Error('User already registered');

  const newUser = await new User({
    firstName, lastName, phone, email, password,
    role:          RoleType.USER,
    authProvider:  'local',
    accountStatus: 'active',
    isVerified:    false,
  }).save();

  const otp = Math.floor(100000 + Math.random() * 900000).toString(); // 6-digit OTP
  newUser.otp        = otp;
  newUser.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
  await newUser.save();

  await sendVerificationOtpEmail({
    to: email,
    otp,
    subject: 'Verify your email - OTP code',
  });

  return {
    _id: newUser._id, firstName, lastName, email,
    role: newUser.role,
    requiresOtp: true,
  };
};


// ── completeGoogleRegisterService — renters / buyers only ───────────────────
export const completeGoogleRegisterService = async (payload) => {
  const { tempToken, role } = payload;

  assertRenterRole(role);

  // Verify temp token
  let decoded;
  try {
    decoded = jwt.verify(tempToken, accessTokenSecrete);
  } catch {
    throw new Error('Invalid or expired session. Please sign in with Google again.');
  }

  if (decoded.purpose !== 'complete-registration')
    throw new Error('Invalid token purpose');

  const user = await User.findById(decoded._id);
  if (!user) throw new Error('User not found');
  if (user.role) throw new Error('Registration already completed');  // prevent re-submit

  user.role          = RoleType.USER;
  user.accountStatus = 'active';
  await user.save();

  const { accessToken, refreshToken } = await createSession(user);
  return { accessToken, refreshToken };
};


export const loginUserService = async ({ email, password }) => {
  if (!email || !password) throw new Error('Email and password are required');

  const user = await User.findOne({ email, deletedAt: null })
    .select('_id firstName lastName email role profileImage accountStatus password loginEnabled');

  // Profile-only accounts (created by an admin, no login) are treated as unknown.
  if (!user || user.loginEnabled === false || !user.password) throw new Error('User not found');

  // Landlords, agencies and agents never sign in (client decision, Dec 8).
  if (isLoginBlockedRole(user.role)) throw new Error(OWNER_LOGIN_DISABLED_MESSAGE);

  const isMatch = await user.comparePassword(user._id, password);
  if (!isMatch) throw new Error('Invalid password');

  if (user.accountStatus === 'pending_payment') {
    throw new Error('Your account is not active yet. Please contact support.');
  }

  if (user.accountStatus === 'suspended') {
    throw new Error('Your account has been suspended. Please contact support.');
  }

  // New session; other logged-in sessions of this account stay valid.
  const { accessToken, refreshToken } = await createSession(user);

  return {
    user: {
      _id: user._id, firstName: user.firstName, lastName: user.lastName,
      email: user.email, role: user.role, profileImage: user.profileImage,
    },
    accessToken,
    refreshToken,
  };
};


/**
 * REFRESH ACCESS TOKEN (rotates only the session that owns this token)
 */
export const refreshAccessTokenService = async (refreshToken) => {
  if (!refreshToken) throw new Error('No refresh token provided');
  return rotateSession(refreshToken);
};


/**
 * FORGET PASSWORD
 */
export const forgetPasswordService = async (email) => {
  if (!email) throw new Error('Email is required');

  const user = await User.findOne({ email, deletedAt: null });
  if (!user || user.loginEnabled === false) throw new Error('Invalid email');
  if (isLoginBlockedRole(user.role)) throw new Error(OWNER_LOGIN_DISABLED_MESSAGE);

  const otp        = Math.floor(100000 + Math.random() * 900000);
  const otpExpires = new Date(Date.now() + emailExpires);

  user.otp = otp; user.otpExpires = otpExpires;
  user.otpVerified = false; user.resetExpires = null;

  await user.save({ validateBeforeSave: false });

  await sendEmail({
    to: email, subject: 'Password Reset OTP',
    html: verificationCodeTemplate(otp),
  });
};


/**
 * VERIFY OTP
 */
export const verifyCodeService = async ({ email, otp }) => {
  if (!email || !otp) throw new Error('Email and otp are required');

  const user = await User.findOne({ email });
  if (!user) throw new Error('Invalid email');
  // A verified code opens a session below, so owner accounts are refused here too.
  if (isLoginBlockedRole(user.role)) throw new Error(OWNER_LOGIN_DISABLED_MESSAGE);

  if (!user.otp || !user.otpExpires) throw new Error('Otp not found');

  if (
    parseInt(user.otp, 10) !== parseInt(otp, 10) ||
    Date.now() > user.otpExpires.getTime()
  ) {
    throw new Error('Invalid or expired otp');
  }

  user.otp = null; user.otpExpires = null;
  user.otpVerified = true;
  user.resetExpires = new Date(Date.now() + 15 * 60 * 1000);
  await user.save({ validateBeforeSave: false });

  if (user.accountStatus !== 'active') {
    return {
      user: {
        _id: user._id, firstName: user.firstName, lastName: user.lastName,
        email: user.email, role: user.role, accountStatus: user.accountStatus,
      },
    };
  }

  const { accessToken, refreshToken } = await createSession(user);

 // Send registration success email
  sendEmail({
    to:      user.email,
    subject: 'Welcome! Your registration is successful',
    html: `
      <h2>Welcome, ${user.firstName}!</h2>
      <p>Your account has been successfully verified and created.</p>
      <p><strong>Email:</strong> ${user.email}</p>
      <p><strong>Role:</strong> ${user.role}</p>
      <p>You can now log in and start using the platform.</p>
      <p>Thank you for joining us!</p>
    `,
  }).catch(err => console.error('Registration success email error:', err.message));


  return {
    accessToken,
    refreshToken,
    user: {
      _id: user._id, firstName: user.firstName, lastName: user.lastName,
      email: user.email, role: user.role, accountStatus: user.accountStatus,
    },
  };
};


/**
 * RESET PASSWORD
 */
export const resetPasswordService = async ({ email, newPassword }) => {
  if (!email || !newPassword) throw new Error('Email and new password are required');

  const user = await User.findOne({ email, deletedAt: null });
  if (!user || user.loginEnabled === false) throw new Error('Invalid email');
  if (isLoginBlockedRole(user.role)) throw new Error(OWNER_LOGIN_DISABLED_MESSAGE);

  if (!user.otpVerified || !user.resetExpires) throw new Error('otp not cleared');
  if (Date.now() > user.resetExpires.getTime()) throw new Error('Reset session expired');

  user.password = newPassword;
  user.otpVerified = false;
  user.resetExpires = null;

  await user.save();

  // A password reset signs the account out everywhere.
  await revokeAllSessions(user._id);
};


/**
 * CHANGE PASSWORD
 */
export const changePasswordService = async ({ userId, oldPassword, newPassword }) => {
  if (!userId || !oldPassword || !newPassword) {
    throw new Error('User id, old password and new password are required');
  }

  const user = await User.findById(userId).select('+password');
  if (!user) throw new Error('User not found');

  const isMatch = await bcrypt.compare(oldPassword, user.password);
  if (!isMatch) throw new Error('Invalid old password');

  const isSame = await bcrypt.compare(newPassword, user.password);
  if (isSame) throw new Error('New password must be different from old password');

  user.password = newPassword;
  await user.save({ validateBeforeSave: false });
};
