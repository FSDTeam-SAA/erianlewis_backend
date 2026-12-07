import express from 'express';
import { verifyToken, adminMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  getOwnerProfileOptions,
  listOwnerProfiles,
  getOwnerProfile,
  createOwnerProfile,
  updateOwnerProfile,
  deleteOwnerProfile,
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

// Public — agency and agent profile pages on the website
export const publicProfileRouter = express.Router();
publicProfileRouter.get('/',      listPublicProfiles);
publicProfileRouter.get('/:slug', getPublicProfile);
