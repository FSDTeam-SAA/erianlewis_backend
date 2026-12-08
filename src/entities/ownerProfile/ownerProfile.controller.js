import { generateResponse } from '../../lib/responseFormate.js';
import {
  OwnerProfileError,
  getOwnerProfileOptionsService,
  listOwnerProfilesService,
  getOwnerProfileService,
  createOwnerProfileService,
  updateOwnerProfileService,
  deleteOwnerProfileService,
  uploadOwnerLogoService,
  listPublicProfilesService,
  getPublicProfileService,
} from './ownerProfile.service.js';

// Known errors become their HTTP status; anything else goes to the error handler.
const handle = (fn, successStatus, message) => async (req, res, next) => {
  try {
    const data = await fn(req);
    return generateResponse(res, successStatus, true, message, data);
  } catch (error) {
    if (error instanceof OwnerProfileError) return generateResponse(res, error.status, false, error.message, null);
    if (error?.name === 'ValidationError') return generateResponse(res, 400, false, error.message, null);
    if (error?.code === 11000) return generateResponse(res, 409, false, 'Email or profile address already in use', null);
    next(error);
  }
};

// ── admin ──
export const getOwnerProfileOptions = handle(() => getOwnerProfileOptionsService(), 200, 'Options fetched');
export const listOwnerProfiles = handle((req) => listOwnerProfilesService(req.query), 200, 'Profiles fetched');
export const getOwnerProfile = handle((req) => getOwnerProfileService(req.params.id), 200, 'Profile fetched');
export const createOwnerProfile = handle((req) => createOwnerProfileService(req.body || {}), 201, 'Profile created');
export const updateOwnerProfile = handle((req) => updateOwnerProfileService(req.params.id, req.body || {}), 200, 'Profile updated');
export const uploadOwnerLogo = handle((req) => uploadOwnerLogoService(req.params.id, req.file), 200, 'Logo uploaded');
export const deleteOwnerProfile = handle((req) => deleteOwnerProfileService(req.params.id), 200, 'Profile deleted');

// ── public ──
export const listPublicProfiles = handle((req) => listPublicProfilesService(req.query), 200, 'Profiles fetched');
export const getPublicProfile = handle((req) => getPublicProfileService(req.params.slug), 200, 'Profile fetched');
