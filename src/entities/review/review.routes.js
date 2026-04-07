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
router.post('/', verifyToken, createReview);
router.get ('/my', verifyToken, getMyReviews);
// Admin list (placed before /:id to avoid "all" being treated as an id)
router.get ('/all', verifyToken, adminMiddleware, adminGetAllReviews);
// Admin toggle (placed before /:id to avoid clash)
router.patch ('/:id/toggle', verifyToken, adminMiddleware, toggleReviewStatus);
router.put   ('/:id/toggle', verifyToken, adminMiddleware, toggleReviewStatus); // PUT alias
router.get ('/:id', verifyToken, getSingleReview);
router.put ('/:id', verifyToken, updateReview);
router.delete('/:id', verifyToken, deleteReview);

// Admin
router.delete('/admin/:id',        verifyToken, adminMiddleware, adminDeleteReview);

export default router;
