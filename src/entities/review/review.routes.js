import express from 'express';
import { verifyToken, adminMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  createReview,
  getPropertyReviews,
  getMyReviews,
  getSingleReview,
  updateReview,
  deleteReview,
  adminGetAllReviews,
  toggleReviewStatus,
  adminDeleteReview,
} from './review.controller.js';

const router = express.Router();

// Public
router.get('/property/:propertyId', getPropertyReviews);

// User
router.post('/',        verifyToken, createReview);
router.get ('/my',      verifyToken, getMyReviews);
router.get ('/:id',     verifyToken, getSingleReview);
router.put ('/:id',     verifyToken, updateReview);
router.delete('/:id',   verifyToken, deleteReview);

// Admin
router.get   ('/admin/all',        verifyToken, adminMiddleware, adminGetAllReviews);
router.patch ('/admin/:id/toggle', verifyToken, adminMiddleware, toggleReviewStatus);
router.delete('/admin/:id',        verifyToken, adminMiddleware, adminDeleteReview);

export default router;