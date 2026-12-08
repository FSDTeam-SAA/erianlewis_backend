import express from 'express';
import { verifyToken, adminMiddleware } from '../../core/middlewares/authMiddleware.js';
import { upload } from '../../core/middlewares/multer.js';
import {
  getOwnerProfileOptions,
  listOwnerProfiles,
  getOwnerProfile,
  createOwnerProfile,
  updateOwnerProfile,
  deleteOwnerProfile,
  uploadOwnerLogo,
  listPublicProfiles,
  getPublicProfile,
} from './ownerProfile.controller.js';

// Admin — landlord / agency / agent profiles (ADMIN and SUPER_ADMIN)
export const ownerProfileAdminRouter = express.Router();
ownerProfileAdminRouter.use(verifyToken, adminMiddleware);
ownerProfileAdminRouter.get('/options', getOwnerProfileOptions);
ownerProfileAdminRouter.get('/',        listOwnerProfiles);
ownerProfileAdminRouter.post('/',       createOwnerProfile);
ownerProfileAdminRouter.get('/:id',     getOwnerProfile);
ownerProfileAdminRouter.put('/:id',     updateOwnerProfile);
ownerProfileAdminRouter.delete('/:id',  deleteOwnerProfile);
ownerProfileAdminRouter.post('/:id/logo', upload.single('logo'), uploadOwnerLogo);

// Public — agency and agent profile pages on the website
export const publicProfileRouter = express.Router();
publicProfileRouter.get('/',      listPublicProfiles);
publicProfileRouter.get('/:slug', getPublicProfile);
