import User from './auth.model.js';
import Plan from '../plan/plan.model.js';
import Stripe from 'stripe';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { refreshTokenSecrete, emailExpires, stripeSecretKey, clientUrl } from '../../core/config/config.js';
import sendEmail from '../../lib/sendEmail.js';
import verificationCodeTemplate from '../../lib/emailTemplates.js';
import RoleType from '../../lib/types.js';

const stripe = new Stripe(stripeSecretKey);
const PAID_ROLES = [RoleType.LANDLORD, RoleType.AGENT];


export const registerUserService = async (payload) => {
  const {
    // Step 1 — personal info
    firstName, lastName, phone, email, password, confirmPassword,

    // Step 2 — role
    role = RoleType.USER,

    // Step 3 — entity type (LANDLORD: individual|business, AGENT: business only)
    entityType,
    individual, // { operatingLocations: [...ids], numberOfProperties: N }
    business,   // { businessName, aboutBusiness, operatingLocations: [...ids], numberOfProperties: N }

    // Step 5 — plan
    planId,
  } = payload;

  // ── Validate personal info ─────────────────────────────────────────────────
  if (!firstName || !lastName) throw new Error('First name and last name are required');
  if (!email || !password)     throw new Error('Email and password are required');
  if (password !== confirmPassword) throw new Error('Passwords do not match');

  // ── Validate role ──────────────────────────────────────────────────────────
  const allowedRoles = [RoleType.USER, RoleType.LANDLORD, RoleType.AGENT];
  if (!allowedRoles.includes(role)) throw new Error('Invalid role');

  // ── Check duplicate ────────────────────────────────────────────────────────
  const existingUser = await User.findOne({ email });
  if (existingUser) throw new Error('User already registered');

  const isPaidRole = PAID_ROLES.includes(role);

  // ── USER — simple registration, no payment ─────────────────────────────────
  if (!isPaidRole) {
    const newUser = new User({
      firstName, lastName, phone, email, password,
      role,
      accountStatus: 'active',
    });
    const user = await newUser.save();
    return {
      _id: user._id, firstName, lastName, phone, email,
      role: user.role,
      accountStatus: user.accountStatus,
      requiresPayment: false,
    };
  }

  // ── LANDLORD / AGENT — validate entity + plan ──────────────────────────────
  if (!entityType) throw new Error('Entity type is required for Landlord or Agent');
  if (!['individual', 'business'].includes(entityType))
    throw new Error('Entity type must be individual or business');

  // AGENT can ONLY be business
  if (role === RoleType.AGENT && entityType !== 'business')
    throw new Error('Agents must register as a business entity');

  // Validate individual fields
  if (entityType === 'individual') {
    if (!individual?.operatingLocations?.length)
      throw new Error('Operating location is required');
    if (individual?.numberOfProperties == null)
      throw new Error('Number of properties is required');
  }

  // Validate business fields
  if (entityType === 'business') {
    if (!business?.businessName)
      throw new Error('Business name is required');
    if (!business?.operatingLocations?.length)
      throw new Error('Operating location is required');
    if (business?.numberOfProperties == null)
      throw new Error('Number of properties is required');
  }

  // Validate plan
  if (!planId) throw new Error('Plan is required for Landlord or Agent');
  const plan = await Plan.findById(planId);
  if (!plan)                    throw new Error('Plan not found');
  if (plan.status !== 'active') throw new Error('Selected plan is not active');

  // Optionally enforce plan is meant for the correct role
  // if (plan.role && plan.role !== role) throw new Error('Selected plan is not valid for your role');

  // ── Save user ──────────────────────────────────────────────────────────────
  const newUser = new User({
    firstName, lastName, phone, email, password,
    role,
    accountStatus: 'pending_payment',
    entityType,
    individual: entityType === 'individual' ? individual : null,
    business:   entityType === 'business'   ? business   : null,
    subscription: { planId },
    stripeSessionId: null,
  });

  const user = await newUser.save();

  // ── Create Stripe checkout session ─────────────────────────────────────────
  const session = await stripe.checkout.sessions.create({
    payment_method_types: ['card'],
    mode: 'payment',
    customer_email: email,
    line_items: [
      {
        price_data: {
          currency: 'usd',
          unit_amount: Math.round(plan.price * 100),
          product_data: {
            name: plan.title || plan.name,
            description: `${plan.billingCycle} plan — up to ${plan.maxProperties ?? 'unlimited'} properties`,
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      userId: user._id.toString(),
      planId: plan._id.toString(),
    },
    success_url: `${clientUrl}/register/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:  `${clientUrl}/register/cancelled`,
  });

  // Save stripe session ID
  user.stripeSessionId = session.id;
  await user.save();

  return {
    _id: user._id, firstName, lastName, phone, email,
    role:            user.role,
    accountStatus:   user.accountStatus,
    requiresPayment: true,
    stripeUrl:       session.url,
  };
};















// old


/**
 * REGISTER
 * USER          → saved as active, can login immediately
 * LANDLORD/AGENT → saved as pending_payment, returns stripeUrl
 */
// export const registerUserService = async (payload) => {
//   const {
//     firstName, lastName, phone, email,
//     password, confirmPassword,
//     role = RoleType.USER,
//     planId, entityType, individual, business,
//   } = payload;

//   if (!firstName || !lastName)      throw new Error('First name and last name are required');
//   if (!email || !password)          throw new Error('Email and password are required');
//   if (password !== confirmPassword) throw new Error('Passwords do not match');

//   const allowedRoles = [RoleType.USER, RoleType.LANDLORD, RoleType.AGENT];
//   if (!allowedRoles.includes(role)) throw new Error('Invalid role');

//   const existingUser = await User.findOne({ email });
//   if (existingUser)                 throw new Error('User already registered');

//   const isPaidRole = PAID_ROLES.includes(role);
//   let plan = null;

//   if (isPaidRole) {
//     if (!planId)     throw new Error('Plan is required for Landlord or Agent');
//     if (!entityType) throw new Error('Entity type is required for Landlord or Agent');
//     if (!['individual', 'business'].includes(entityType)) {
//       throw new Error('Entity type must be individual or business');
//     }

//     plan = await Plan.findById(planId);
//     if (!plan)                    throw new Error('Plan not found');
//     if (plan.status !== 'active') throw new Error('Selected plan is not active');

//     if (entityType === 'individual') {
//       if (!individual?.operatingLocations?.length) throw new Error('Operating location is required');
//       if (individual?.numberOfProperties == null)  throw new Error('Number of properties is required');
//     }

//     if (entityType === 'business') {
//       if (!business?.businessName)               throw new Error('Business name is required');
//       if (!business?.operatingLocations?.length) throw new Error('Operating location is required');
//       if (business?.numberOfProperties == null)  throw new Error('Number of properties is required');
//     }
//   }

//   // Save user to DB
//   const newUser = new User({
//     firstName, lastName, phone, email, password, role,
//     accountStatus: isPaidRole ? 'pending_payment' : 'active',
//     entityType:    isPaidRole ? entityType : null,
//     individual:    isPaidRole && entityType === 'individual' ? individual : null,
//     business:      isPaidRole && entityType === 'business'   ? business   : null,
//     subscription:  isPaidRole ? { planId } : {},
//   });

//   const user = await newUser.save();

//   // USER — done, no payment needed
//   if (!isPaidRole) {
//     return {
//       _id: user._id, firstName, lastName, phone, email,
//       role: user.role,
//       accountStatus: user.accountStatus,
//       requiresPayment: false,
//     };
//   }

//   // LANDLORD / AGENT — create Stripe checkout session
//   const session = await stripe.checkout.sessions.create({
//     payment_method_types: ['card'],
//     mode: 'payment',
//     customer_email: email,
//     line_items: [
//       {
//         price_data: {
//           currency: 'usd',
//           unit_amount: Math.round(plan.price * 100),
//           product_data: {
//             name: plan.title || plan.name,
//             description: `${plan.billingCycle} subscription — up to ${plan.maxProperties ?? 'unlimited'} properties`,
//           },
//         },
//         quantity: 1,
//       },
//     ],
//     metadata: {
//       userId: user._id.toString(),
//       planId: plan._id.toString(),
//     },
//     success_url: `${clientUrl}/register/success?session_id={CHECKOUT_SESSION_ID}`,
//     cancel_url:  `${clientUrl}/register/cancelled`,
//   });

//   return {
//     _id: user._id, firstName, lastName, phone, email,
//     role:            user.role,
//     accountStatus:   user.accountStatus,
//     requiresPayment: true,
//     stripeUrl:       session.url,
//   };
// };


/**
 * CONFIRM PAYMENT
 * Called by Stripe webhook → activates account + stores full plan info
 */
export const confirmPaymentService = async ({ userId, stripeSessionId }) => {
  const user = await User.findById(userId).populate('subscription.planId');
  if (!user) throw new Error('User not found');

  if (user.accountStatus === 'active') throw new Error('Account already active');

  const plan = user.subscription?.planId;
  if (!plan) throw new Error('Plan not found on user');

  const now = new Date();
  let endDate = null;

  if (plan.billingCycle === 'monthly') {
    endDate = new Date(now);
    endDate.setMonth(endDate.getMonth() + 1);
  } else if (plan.billingCycle === 'yearly') {
    endDate = new Date(now);
    endDate.setFullYear(endDate.getFullYear() + 1);
  }

  user.accountStatus          = 'active';
  user.hasActiveSubscription  = true;
  user.stripeSessionId        = stripeSessionId || null;
  user.subscription.startDate = now;
  user.subscription.endDate   = endDate;
  user.subscriptionExpireDate = endDate;

  await user.save({ validateBeforeSave: false });

  const updatedUser = await User.findById(userId).populate('subscription.planId');

  return {
    _id:                   updatedUser._id,
    email:                 updatedUser.email,
    role:                  updatedUser.role,
    accountStatus:         updatedUser.accountStatus,
    hasActiveSubscription: updatedUser.hasActiveSubscription,
    subscription: {
      plan: {
        _id:             plan._id,
        name:            plan.name,
        title:           plan.title,
        price:           plan.price,
        billingCycle:    plan.billingCycle,
        maxProperties:   plan.maxProperties,
        displayFeatures: plan.displayFeatures,
      },
      startDate: updatedUser.subscription.startDate,
      endDate:   updatedUser.subscription.endDate,
    },
  };
};


/**
 * LOGIN — blocks pending_payment accounts
 */
// export const loginUserService = async ({ email, password }) => {
//   if (!email || !password) throw new Error('Email and password are required');

//   const user = await User.findOne({ email })
//     .select('_id firstName lastName email role profileImage accountStatus password');

//   if (!user) throw new Error('User not found');

//   const isMatch = await user.comparePassword(user._id, password);
//   if (!isMatch) throw new Error('Invalid password');

//   if (user.accountStatus === 'pending_payment') {
//     throw new Error('Payment pending. Please complete your subscription to login');
//   }

//   if (user.accountStatus === 'suspended') {
//     throw new Error('Your account has been suspended. Please contact support.');
//   }

//   const payload      = { _id: user._id, role: user.role };
//   const accessToken  = user.generateAccessToken(payload);
//   const refreshToken = user.generateRefreshToken(payload);

//   user.refreshToken = refreshToken;
//   await user.save({ validateBeforeSave: false });

//   return {
//     user: {
//       _id: user._id, firstName: user.firstName, lastName: user.lastName,
//       email: user.email, role: user.role, profileImage: user.profileImage,
//     },
//     accessToken,
//     refreshToken,
//   };
// };


export const loginUserService = async ({ email, password }) => {
  if (!email || !password) throw new Error('Email and password are required');

  const user = await User.findOne({ email })
    .select('_id firstName lastName email role profileImage accountStatus password');

  if (!user) throw new Error('User not found');

  const isMatch = await user.comparePassword(user._id, password);
  if (!isMatch) throw new Error('Invalid password');

  if (user.accountStatus === 'pending_payment') {
    throw new Error('Payment pending. Please complete your subscription to login');
  }

  if (user.accountStatus === 'suspended') {
    throw new Error('Your account has been suspended. Please contact support.');
  }

  const payload      = { _id: user._id, role: user.role };
  const accessToken  = user.generateAccessToken(payload);
  const refreshToken = user.generateRefreshToken(payload);

  user.refreshToken = refreshToken;
  await user.save({ validateBeforeSave: false });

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
 * REFRESH ACCESS TOKEN
 */
export const refreshAccessTokenService = async (refreshToken) => {
  if (!refreshToken) throw new Error('No refresh token provided');

  const user = await User.findOne({ refreshToken });
  if (!user) throw new Error('Invalid refresh token');

  const decoded = jwt.verify(refreshToken, refreshTokenSecrete);
  if (!decoded || decoded._id !== user._id.toString()) throw new Error('Invalid refresh token');

  const payload         = { _id: user._id, role: user.role };
  const accessToken     = user.generateAccessToken(payload);
  const newRefreshToken = user.generateRefreshToken(payload);

  user.refreshToken = newRefreshToken;
  await user.save({ validateBeforeSave: false });

  return { accessToken, refreshToken: newRefreshToken };
};


/**
 * FORGET PASSWORD
 */
export const forgetPasswordService = async (email) => {
  if (!email) throw new Error('Email is required');

  const user = await User.findOne({ email });
  if (!user) throw new Error('Invalid email');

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
};


/**
 * RESET PASSWORD
 */
export const resetPasswordService = async ({ email, newPassword }) => {
  if (!email || !newPassword) throw new Error('Email and new password are required');

  const user = await User.findOne({ email });
  if (!user) throw new Error('Invalid email');

  if (!user.otpVerified || !user.resetExpires) throw new Error('otp not cleared');
  if (Date.now() > user.resetExpires.getTime()) throw new Error('Reset session expired');

  user.password = newPassword;
  user.otpVerified = false;
  user.resetExpires = null;

  await user.save();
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