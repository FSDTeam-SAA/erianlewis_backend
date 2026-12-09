import express from 'express';
import { verifyToken, optionalAuth, adminMiddleware, landlordOrAgentMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  createInquiry,
  getLandlordInquiries,
  getLandlordInquiryById,
  replyToInquiry,
  updateInquiryStatus,
  adminGetAllInquiries,
  adminGetInquiryById,
  addAdminNote,
  deleteAdminNote,
  adminDeleteInquiry,
  adminUpdateInquiryStatus,
} from './inquiry.controller.js';

const router = express.Router();

// Public — anyone can submit an inquiry (linked to the account when logged in).
// It goes to the Alora team only, never to the listing owner (M8).
router.post('/', optionalAuth, createInquiry);

// Reply by email (admins; the reply is sent in the name of the Alora team)
router.post('/:id/reply', verifyToken, replyToInquiry);

// Landlord / Agent — unreachable since M8 (owners cannot sign in); kept for a
// possible owner dashboard later.
router.get ('/',         verifyToken, landlordOrAgentMiddleware, getLandlordInquiries);
router.get ('/:id',      verifyToken, landlordOrAgentMiddleware, getLandlordInquiryById);
router.put('/:id/status', verifyToken, landlordOrAgentMiddleware, updateInquiryStatus);

// Admin
router.get   ('/admin/all',  verifyToken, adminMiddleware, adminGetAllInquiries);
router.get   ('/admin/:id',   verifyToken, adminMiddleware, adminGetInquiryById);
router.patch ('/admin/:id/status', verifyToken, adminMiddleware, adminUpdateInquiryStatus);
router.post  ('/admin/:id/notes', verifyToken, adminMiddleware, addAdminNote);
router.delete('/admin/:id/notes/:noteId', verifyToken, adminMiddleware, deleteAdminNote);
router.delete('/admin/:id', verifyToken, adminMiddleware, adminDeleteInquiry);

export default router;