import RoleType from '../../lib/types.js';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import auditPlugin from '../auditLog/auditLog.plugin.js';
import { PRICING_TIER_VALUES } from '../../lib/ownerProfile.js';
import {
  accessTokenExpires,
  accessTokenSecrete,
  refreshTokenExpires,
  refreshTokenSecrete,
} from '../../core/config/config.js';


const AddressSchema = new mongoose.Schema({
  country:    { type: String, default: '' },
  cityState:  { type: String, default: '' },
  roadArea:   { type: String, default: '' },
  postalCode: { type: String, default: '' },
  taxId:      { type: String, default: '' },
}, { _id: false });


// Individual entity info — for LANDLORD / AGENT who chose "individual"
const IndividualSchema = new mongoose.Schema({
  operatingLocations: { type: [mongoose.Schema.Types.ObjectId], ref: 'Island', default: [] },
  numberOfProperties: { type: Number, default: 0 },
}, { _id: false });


// Business entity info — for LANDLORD / AGENT who chose "business"
const BusinessSchema = new mongoose.Schema({
  businessName:       { type: String, default: '' },
  aboutBusiness:      { type: String, default: '' },
  operatingLocations: { type: [mongoose.Schema.Types.ObjectId], ref: 'Island', default: [] },
  numberOfProperties: { type: Number, default: 0 },
}, { _id: false });


const SessionSchema = new mongoose.Schema({
  tokenHash:  { type: String, required: true },
  createdAt:  { type: Date,   default: Date.now },
  lastUsedAt: { type: Date,   default: Date.now },
  ip:         { type: String, default: null },
  userAgent:  { type: String, default: null },
});


const UserSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    lastName:  { type: String, required: true, trim: true },
    phone:     { type: String, default: '' },
    email:     { type: String, required: true, unique: true },
    password:  { type: String, required: true },
    username:  { type: String },
    dob:       { type: Date,   default: null },
    gender: {
      type: String,
      enum: ['male', 'female', 'other'],
      default: 'male',
    },


    // for social login
    googleId:     { type: String, default: null },
    authProvider: { type: String, enum: ['local', 'google'], default: 'local' },


    role: {
      type: String,
      default: RoleType.USER,
      enum: [...Object.values(RoleType), null],
    },

    // false = profile-only account created by an admin (cannot log in)
    loginEnabled: { type: Boolean, default: true },

    // Soft delete: account is hidden and blocked, record kept for the activity log
    deletedAt: { type: Date, default: null },

    // LANDLORD / AGENT only
    entityType: { type: String, enum: ['individual', 'business', null], default: null },
    individual: { type: IndividualSchema, default: null },
    business:   { type: BusinessSchema,   default: null },

    // ── Owner profile (LANDLORD / AGENCY / AGENT), managed by admins ─────────
    // Public page address for agencies and agents (/agencies/:slug, /agents/:slug).
    // Not set for other accounts; unique when set.
    slug:        { type: String, trim: true, lowercase: true },
    // Recognition label shown next to the type on the website, e.g. "Top agent".
    badge:       { type: String, trim: true, default: '', maxlength: 40 },
    // Stored label only (no payment on the platform). Values: src/lib/ownerProfile.js
    pricingTier: { type: String, enum: [...PRICING_TIER_VALUES, null], default: null },
    // The owner's own website (http/https only), linked from the public profile.
    websiteUrl:  { type: String, trim: true, default: '' },
    // Logo image URL shown on the public profile and listing cards.
    logo:        { type: String, trim: true, default: '' },
    // AGENT only: the agency this agent works for (optional).
    agencyId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // pending_payment = registered under the old paid sign-up and never paid (kept as is;
    //                   an admin activates it manually). No new accounts get this status.
    // active          = can log in
    // null            = USER (no payment needed)
    accountStatus: {
      type: String,
      enum: ['pending_payment', 'active', 'suspended', null],
      default: null,
    },

    stripeSessionId:   { type: String, default: null },

    // Stored temporarily when cron creates a checkout for a paid downgrade.
    // Frontend reads this to show "Complete your plan downgrade — pay now" banner.
    // Cleared once the user pays (webhook) or cancels.
    stripeCheckoutUrl: { type: String, default: null },

    // ── Active subscription ────────────────────────────────────────────────────
    subscription: {
      planId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', default: null },
      startDate: { type: Date, default: null },
      endDate:   { type: Date, default: null },
    },

    hasActiveSubscription:  { type: Boolean, default: false },
    subscriptionExpireDate: { type: Date,    default: null },

    // ── Pending subscription change (downgrade / cancel) ──────────────────────
    // Applied automatically by cron when current subscription expires.
    pendingPlan: {
      // "downgrade" = switch to a cheaper plan at expiry
      // "cancel"    = do NOT renew; set hasActiveSubscription = false at expiry
      action:    { type: String, enum: ['downgrade', 'cancel', null], default: null },
      planId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', default: null },
      createdAt: { type: Date, default: null },
    },

    bio:     { type: String, default: '' },
    address: { type: AddressSchema, default: () => ({}) },

    profileImage:      { type: String,   default: '' },
    multiProfileImage: { type: [String], default: [] },
    pdfFile:           { type: String,   default: '' },

    otp:          { type: String,  default: null },
    otpExpires:   { type: Date,    default: null },
    otpVerified:  { type: Boolean, default: false },
    resetExpires: { type: Date,    default: null },

    isVerified:   { type: Boolean, default: false },
    // Legacy single-session field. Kept so existing data stays intact;
    // new logins use `sessions` (see src/lib/session.js).
    refreshToken: { type: String,  default: '', select: false },

    // One entry per logged-in device/browser, so several sessions
    // (e.g. several admins, or one admin on two devices) can be active at once.
    sessions: {
      type: [SessionSchema],
      default: [],
      select: false,
    },

    searchUsage: {
      used:      { type: Number, default: 0 },
      resetDate: { type: Date,   default: null },
    },

    blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    language:     { type: String, default: 'en' },
  },
  { timestamps: true }
);


UserSchema.index({ slug: 1 }, { unique: true, sparse: true });
UserSchema.index({ agencyId: 1 });
UserSchema.index({ role: 1, deletedAt: 1 });

// Hash password before save
UserSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

// Compare password
UserSchema.methods.comparePassword = async function (id, plainPassword) {
  const { password: hashedPassword } = await User.findById(id).select('password');
  return bcrypt.compare(plainPassword, hashedPassword);
};

// Generate ACCESS TOKEN
UserSchema.methods.generateAccessToken = function (payload) {
  return jwt.sign(payload, accessTokenSecrete, { expiresIn: accessTokenExpires });
};

// Generate REFRESH TOKEN
UserSchema.methods.generateRefreshToken = function (payload) {
  return jwt.sign(payload, refreshTokenSecrete, { expiresIn: refreshTokenExpires });
};

// Activity log: record every admin create / update / delete on accounts.
const AUDIT_ENTITY_BY_ROLE = {
  [RoleType.USER]: 'user',
  [RoleType.LANDLORD]: 'landlord',
  [RoleType.AGENCY]: 'agency',
  [RoleType.AGENT]: 'agent',
  [RoleType.ADMIN]: 'admin',
  [RoleType.SUPER_ADMIN]: 'admin',
};
UserSchema.plugin(auditPlugin, {
  entityType: (doc) => AUDIT_ENTITY_BY_ROLE[doc?.role] || 'user',
  label: (doc) => doc?.email || [doc?.firstName, doc?.lastName].filter(Boolean).join(' '),
  ignore: ['sessions', 'refreshToken', 'otp', 'otpExpires', 'otpVerified', 'resetExpires', 'searchUsage'],
  redact: ['password'],
  softDeleteField: 'deletedAt',
});

const User = mongoose.models.User || mongoose.model('User', UserSchema);
export default User;