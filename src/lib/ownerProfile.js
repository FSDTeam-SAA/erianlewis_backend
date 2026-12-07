import RoleType from './types.js';

// Pricing tiers for agencies, agents and landlords. A stored label only: there is
// no payment on the platform. This is the one place the list is defined; the admin
// dashboard reads it from GET /owner-profiles/options. Rename labels freely; changing
// a `value` needs a migration for accounts that already use it.
export const PRICING_TIERS = Object.freeze([
  Object.freeze({ value: 'basic', label: 'Basic' }),
  Object.freeze({ value: 'standard', label: 'Standard' }),
  Object.freeze({ value: 'premium', label: 'Premium' }),
]);
export const PRICING_TIER_VALUES = Object.freeze(PRICING_TIERS.map((t) => t.value));

// Roles that get a public profile page (/agencies/:slug, /agents/:slug).
export const PUBLIC_PROFILE_ROLES = Object.freeze([RoleType.AGENCY, RoleType.AGENT]);
export const hasPublicProfile = (role) => PUBLIC_PROFILE_ROLES.includes(role);

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SLUG_LENGTH = 80;

// "Sunset Realty & Co." -> "sunset-realty-co"
export const slugify = (value) =>
  String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');

// Name shown on the website: the agency (business) name for agencies and business
// accounts, otherwise the person's name.
export const displayNameOf = (user) => {
  const businessName = user?.business?.businessName?.trim();
  if (businessName && (user.role === RoleType.AGENCY || user.entityType === 'business')) return businessName;
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
};

// Finds a free slug: "name", then "name-2", "name-3", ...
// `isTaken(slug)` resolves to true when another account already uses it.
export const uniqueSlug = async (base, isTaken) => {
  const root = slugify(base) || 'profile';
  for (let n = 1; n < 1000; n += 1) {
    const suffix = n === 1 ? '' : `-${n}`;
    const candidate = `${root.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new Error('Could not find a free profile address');
};

// Only http(s) links are stored, so a profile cannot carry a javascript: link.
export const normalizeWebsiteUrl = (value) => {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) return null;
  return url.toString();
};
