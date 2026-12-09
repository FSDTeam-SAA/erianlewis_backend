import { adminNotificationEmail } from '../core/config/config.js';
import Settings from '../entities/settings/settings.model.js';
import User from '../entities/auth/auth.model.js';
import { ADMIN_ROLES } from './types.js';
import sendEmail from './sendEmail.js';

// Inquiries and viewing requests go to the Alora team only (client decision, Dec 8):
// never to the listing owner.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const parseList = (value) =>
  [...new Set(String(value || '').split(/[,;\s]+/).map((e) => e.trim()).filter((e) => EMAIL_PATTERN.test(e)))];

/**
 * Who is told about a new inquiry or viewing request:
 * 1. ADMIN_NOTIFICATION_EMAIL (comma-separated), when set;
 * 2. otherwise the support emails from the dashboard settings;
 * 3. otherwise every active admin account.
 */
export const getAdminNotificationRecipients = async () => {
  const configured = parseList(adminNotificationEmail);
  if (configured.length) return configured;

  const settings = await Settings.findOne({ singleton: true }).select('contactSupport.emailAddresses').lean();
  const fromSettings = parseList((settings?.contactSupport?.emailAddresses || []).join(','));
  if (fromSettings.length) return fromSettings;

  const admins = await User.find({ role: { $in: ADMIN_ROLES }, deletedAt: null, accountStatus: { $ne: 'suspended' } })
    .select('email')
    .lean();
  return parseList(admins.map((a) => a.email).join(','));
};

// User-typed text is escaped before it goes into an email.
export const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const textToHtml = (value) => escapeHtml(value).replace(/\r?\n/g, '<br/>');

/** Sends one email per admin recipient. Never throws: a mail problem must not fail the request. */
export const notifyAdmins = async ({ subject, html }) => {
  try {
    const recipients = await getAdminNotificationRecipients();
    if (!recipients.length) {
      console.warn('[notifyAdmins] no recipient: set ADMIN_NOTIFICATION_EMAIL');
      return [];
    }
    await Promise.all(recipients.map((to) => sendEmail({ to, subject, html })));
    return recipients;
  } catch (err) {
    console.error('[notifyAdmins] failed:', err.message);
    return [];
  }
};
