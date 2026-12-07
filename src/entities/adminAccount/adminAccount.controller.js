import { generateResponse } from '../../lib/responseFormate.js';
import {
  AdminAccountError,
  listAdminsService,
  getAdminService,
  createAdminService,
  updateAdminService,
  setAdminActiveService,
  resetAdminPasswordService,
  deleteAdminService,
} from './adminAccount.service.js';

// Known errors become their HTTP status; anything else goes to the error handler.
const handle = (fn, successStatus, message) => async (req, res, next) => {
  try {
    const data = await fn(req);
    return generateResponse(res, successStatus, true, message, data);
  } catch (error) {
    if (error instanceof AdminAccountError) return generateResponse(res, error.status, false, error.message, null);
    if (error?.name === 'ValidationError') return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};

export const listAdmins = handle(
  (req) => listAdminsService(req.query),
  200, 'Admins fetched',
);

export const getAdmin = handle(
  (req) => getAdminService(req.params.id),
  200, 'Admin fetched',
);

export const createAdmin = handle(
  (req) => createAdminService(req.body || {}),
  201, 'Admin created',
);

export const updateAdmin = handle(
  (req) => updateAdminService(req.params.id, req.body || {}, req.user._id),
  200, 'Admin updated',
);

export const deactivateAdmin = handle(
  (req) => setAdminActiveService(req.params.id, false, req.user._id),
  200, 'Admin deactivated',
);

export const activateAdmin = handle(
  (req) => setAdminActiveService(req.params.id, true, req.user._id),
  200, 'Admin activated',
);

export const resetAdminPassword = handle(
  (req) => resetAdminPasswordService(req.params.id, req.body?.password),
  200, 'Password reset',
);

export const deleteAdmin = handle(
  (req) => deleteAdminService(req.params.id, req.user._id),
  200, 'Admin deleted',
);
