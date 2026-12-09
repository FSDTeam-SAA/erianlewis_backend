
import jwt from 'jsonwebtoken';
import {accessTokenSecrete} from '../../core/config/config.js';
import RoleType, { isAdminRole, isOwnerRole, isLoginBlockedRole, OWNER_LOGIN_DISABLED_MESSAGE } from '../../lib/types.js';
import User from '../../entities/auth/auth.model.js';
import { generateResponse } from '../../lib/responseFormate.js';
import { setRequestActor } from '../../lib/requestContext.js';


// Loads the user for a decoded access token. Returns null when the token's
// session was logged out, or the account is deleted / profile-only.
const loadUserForToken = async (decoded) => {
  const filter = { _id: decoded._id, deletedAt: null };
  // Tokens carry a session id (sid) since multi-session support; a logged-out
  // session's access token stops working immediately.
  if (decoded.sid) filter['sessions._id'] = decoded.sid;

  const user = await User.findOne(filter).select('-password -createdAt -updatedAt -__v');
  if (!user || user.loginEnabled === false) return null;
  return user;
};


export const verifyToken = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return generateResponse(res, 401, false, 'No token, auth denied', null);

  try {
    const decoded = jwt.verify(token, accessTokenSecrete);
    const user = await loadUserForToken(decoded);

    if (!user) {
      return generateResponse(res, 401, false, 'User not found', null);
    }

    // Tokens issued to landlords / agencies / agents before login was turned off stop working.
    if (isLoginBlockedRole(user.role)) {
      return generateResponse(res, 403, false, OWNER_LOGIN_DISABLED_MESSAGE, null);
    }

    if (user.accountStatus === 'suspended') {
      return generateResponse(res, 403, false, 'Your account has been suspended. Please contact support.', null);
    }

    req.user = user;
    req.sessionId = decoded.sid || null;
    setRequestActor(user, req.sessionId);
    next();
  }
  catch (err) {
    if (err.name === "TokenExpiredError") {
      return generateResponse(res, 401, false, 'Token expired', null);
    }
    else if (err.name === "JsonWebTokenError") {
      return generateResponse(res, 401, false, 'Token is not valid', null);
    }
    else if (err.name === "NotBeforeError") {
      return generateResponse(res, 401, false, 'Token not active', null);
    }
    else {
      next(err);
    }
  }
};

export const optionalAuth = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, accessTokenSecrete);
    const user = await loadUserForToken(decoded);
    if (user && user.accountStatus !== 'suspended' && !isLoginBlockedRole(user.role)) {
      req.user = user;
      req.sessionId = decoded.sid || null;
      setRequestActor(user, req.sessionId);
    }
  } catch (_) {
    // invalid/expired token — ignore and continue as guest
  }
  next();
};

const userMiddleware = (req, res, next) => {
  if (!req.user) {
    return generateResponse(res, 401, false, 'Unauthorized: User not found', null);
  }
  if (req.user.role !== RoleType.USER) {
    return generateResponse(res, 403, false, 'User access only', null);
  }
  next();
};


// ADMIN or SUPER_ADMIN
const adminMiddleware = (req, res, next) => {
  if (!req.user) {
    return generateResponse(res, 401, false, 'Unauthorized: Admin not found', null);
  }
  if (!isAdminRole(req.user.role)) {
    return generateResponse(res, 403, false, 'Admin access only', null);
  }
  next();
};

// SUPER_ADMIN only (admin management, activity log)
export const superAdminMiddleware = (req, res, next) => {
  if (!req.user) return generateResponse(res, 401, false, 'Unauthorized', null);
  if (req.user.role !== RoleType.SUPER_ADMIN) {
    return generateResponse(res, 403, false, 'Super admin access only', null);
  }
  next();
};

export const landlordMiddleware = (req, res, next) => {
  if (!req.user) return generateResponse(res, 401, false, 'Unauthorized', null);
  if (req.user.role !== RoleType.LANDLORD) return generateResponse(res, 403, false, 'Landlord access only', null);
  next();
};


export const agentMiddleware = (req, res, next) => {
  if (!req.user) return generateResponse(res, 401, false, 'Unauthorized', null);
  if (req.user.role !== RoleType.AGENT) return generateResponse(res, 403, false, 'Agent access only', null);
  next();
};


// Listing owners: LANDLORD, AGENCY or AGENT
export const landlordOrAgentMiddleware = (req, res, next) => {
  if (!req.user) return generateResponse(res, 401, false, 'Unauthorized', null);
  if (!isOwnerRole(req.user.role)) {
    return generateResponse(res, 403, false, 'Landlord or Agent access only', null);
  }
  next();
};

const userAdminMiddleware = (req, res, next) => {
  const { role } = req.user || {};

  if (role !== RoleType.USER && !isAdminRole(role)) {
    return generateResponse(res, 403, false, 'User, Admin or Seller access only', null);
  }
  next();
};


export { userMiddleware, adminMiddleware, userAdminMiddleware };
