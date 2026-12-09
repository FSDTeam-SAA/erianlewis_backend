import express from 'express';
import { verifyToken, adminMiddleware, userMiddleware, landlordOrAgentMiddleware } from '../../core/middlewares/authMiddleware.js';
import {
  getAvailability,
  saveAvailability,
  getBlockedDates,
  addBlockedDate,
  deleteBlockedDate,
  getMyAppointments,
  updateAppointmentStatus,
  deleteAppointment,
  getAllAppointments,
  getViewingOptions,
  createViewingRequest,
  listViewingRequests,
  getViewingRequest,
  updateViewingRequest,
  slotBookingRemoved,
} from './appointment.controller.js';

const router = express.Router();

// ─── VIEWING REQUESTS (M8) ───────────────────
// A logged-in renter asks for a viewing; it goes to the Alora team only.
router.get ('/request/options', getViewingOptions);
router.post('/request',         verifyToken, userMiddleware, createViewingRequest);

// Admin — all viewing requests (old slot bookings included)
router.get  ('/admin',     verifyToken, adminMiddleware, listViewingRequests);
router.get  ('/admin/:id', verifyToken, adminMiddleware, getViewingRequest);
router.patch('/admin/:id', verifyToken, adminMiddleware, updateViewingRequest);

// Older admin list (raw appointment documents), kept for compatibility.
router.get('/all', verifyToken, adminMiddleware, getAllAppointments);

// ─── RETIRED: slot booking against owner availability ─────────────
router.post('/book',            slotBookingRemoved);
router.get ('/available-slots', slotBookingRemoved);

// ─── OWNER-ONLY (unreachable since M8) ───────
// Landlords, agencies and agents cannot sign in (see OWNER_LOGIN_ENABLED in
// src/lib/types.js), so verifyToken refuses every owner token before these run.
// Kept, with their data, for a possible owner "mini dashboard" later.
router.get   ('/availability',      verifyToken, landlordOrAgentMiddleware, getAvailability);
router.post  ('/availability',      verifyToken, landlordOrAgentMiddleware, saveAvailability);
router.get   ('/blocked-dates',     verifyToken, landlordOrAgentMiddleware, getBlockedDates);
router.post  ('/blocked-dates',     verifyToken, landlordOrAgentMiddleware, addBlockedDate);
router.delete('/blocked-dates/:id', verifyToken, landlordOrAgentMiddleware, deleteBlockedDate);
router.get   ('/my',                verifyToken, landlordOrAgentMiddleware, getMyAppointments);
router.put   ('/:id/status',        verifyToken, landlordOrAgentMiddleware, updateAppointmentStatus);
router.delete('/:id',               verifyToken, landlordOrAgentMiddleware, deleteAppointment);

export default router;
