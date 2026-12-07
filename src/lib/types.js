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

export default RoleType;
