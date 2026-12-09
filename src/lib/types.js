const RoleType = Object.freeze({
  USER: 'USER',
  ADMIN: 'ADMIN',
  SUPER_ADMIN: 'SUPER_ADMIN',
  LANDLORD: 'LANDLORD',
  AGENCY: 'AGENCY',
  AGENT: 'AGENT',
});

// Roles that can use the admin dashboard and admin APIs
export const ADMIN_ROLES = Object.freeze([RoleType.SUPER_ADMIN, RoleType.ADMIN]);

// Roles that own listings (landlord / agency / agent profiles)
export const OWNER_ROLES = Object.freeze([RoleType.LANDLORD, RoleType.AGENCY, RoleType.AGENT]);

export const isAdminRole = (role) => ADMIN_ROLES.includes(role);
export const isOwnerRole = (role) => OWNER_ROLES.includes(role);

// Client decision (Dec 8): landlords, agencies and agents never sign in. Their
// profiles and listings are managed by the Alora team; only renters / buyers and
// admins have logins. The owner accounts, their data and the owner-only APIs are
// kept, so a future "mini dashboard" can turn this back on in one place.
export const OWNER_LOGIN_ENABLED = false;
export const OWNER_LOGIN_DISABLED_MESSAGE =
  'Landlord, agency and agent accounts cannot sign in. The Alora team manages these profiles. Please contact us if you need help.';
export const isLoginBlockedRole = (role) => !OWNER_LOGIN_ENABLED && isOwnerRole(role);

export default RoleType;
