import { generateResponse } from '../../lib/responseFormate.js';
import {
  getAvailabilityService,
  saveAvailabilityService,
  getBlockedDatesService,
  addBlockedDateService,
  deleteBlockedDateService,
  getMyAppointmentsService,
  updateAppointmentStatusService,
  deleteAppointmentService,
  getAllAppointmentsService,
} from './appointment.service.js';
import {
  ViewingRequestError,
  getViewingRequestOptions,
  createViewingRequestService,
  listViewingRequestsService,
  getViewingRequestService,
  updateViewingRequestService,
} from './viewingRequest.service.js';


// ─── AVAILABILITY ───────────────────────────

export const getAvailability = async (req, res, next) => {
  try {
    const data = await getAvailabilityService(req.user._id);
    return generateResponse(res, 200, true, 'Availability fetched', data);
  } catch (error) { next(error); }
};

export const saveAvailability = async (req, res, next) => {
  try {
    const { schedule } = req.body;
    if (!schedule) return generateResponse(res, 400, false, 'Schedule is required', null);
    const data = await saveAvailabilityService(req.user._id, schedule);
    return generateResponse(res, 200, true, 'Availability saved', data);
  } catch (error) { next(error); }
};


// ─── BLOCKED DATES ───────────────────────────

export const getBlockedDates = async (req, res, next) => {
  try {
    const data = await getBlockedDatesService(req.user._id);
    return generateResponse(res, 200, true, 'Blocked dates fetched', data);
  } catch (error) { next(error); }
};

export const addBlockedDate = async (req, res, next) => {
  try {
    const data = await addBlockedDateService(req.user._id, req.body);
    return generateResponse(res, 201, true, 'Date blocked successfully', data);
  } catch (error) {
    if (error.message === 'Date is required')              return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Invalid date')                  return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'This date is already blocked')  return generateResponse(res, 400, false, error.message, null);
    next(error);
  }
};

export const deleteBlockedDate = async (req, res, next) => {
  try {
    await deleteBlockedDateService(req.user._id, req.params.id);
    return generateResponse(res, 200, true, 'Blocked date removed', null);
  } catch (error) {
    if (error.message === 'Blocked date not found') return generateResponse(res, 404, false, error.message, null);
    next(error);
  }
};


// ─── APPOINTMENTS ────────────────────────────

export const getMyAppointments = async (req, res, next) => {
  try {
    const { page, limit, status, date } = req.query;
    const data = await getMyAppointmentsService(req.user._id, { page, limit, status, date });
    return generateResponse(res, 200, true, 'Appointments fetched', data);
  } catch (error) { next(error); }
};

export const updateAppointmentStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    const data = await updateAppointmentStatusService(req.user._id, req.params.id, status);
    return generateResponse(res, 200, true, 'Appointment status updated', data);
  } catch (error) {
    if (error.message === 'Invalid status')        return generateResponse(res, 400, false, error.message, null);
    if (error.message === 'Appointment not found') return generateResponse(res, 404, false, error.message, null);
    next(error);
  }
};

export const deleteAppointment = async (req, res, next) => {
  try {
    await deleteAppointmentService(req.user._id, req.params.id);
    return generateResponse(res, 200, true, 'Appointment deleted', null);
  } catch (error) {
    if (error.message === 'Appointment not found') return generateResponse(res, 404, false, error.message, null);
    next(error);
  }
};

export const getAllAppointments = async (req, res, next) => {
  try {
    const { page, limit, status, date } = req.query;
    const data = await getAllAppointmentsService({ page, limit, status, date });
    return generateResponse(res, 200, true, 'All appointments fetched', data);
  } catch (error) { next(error); }
};

// ─── VIEWING REQUESTS (M8) ──────────────────
// Renters request a viewing; the Alora team arranges it. Owners are not involved.

const sendViewingError = (res, next, error) => {
  if (error instanceof ViewingRequestError) return generateResponse(res, error.status, false, error.message, null);
  return next(error);
};

export const getViewingOptions = (req, res) =>
  generateResponse(res, 200, true, 'Viewing request options', getViewingRequestOptions());

export const createViewingRequest = async (req, res, next) => {
  try {
    const data = await createViewingRequestService(req.user, req.body);
    return generateResponse(res, 201, true, 'Viewing request sent. Our team will contact you.', data);
  } catch (error) { return sendViewingError(res, next, error); }
};

export const listViewingRequests = async (req, res, next) => {
  try {
    const { page, limit, status, search, propertyId, from, to } = req.query;
    const data = await listViewingRequestsService({ page, limit, status, search, propertyId, from, to });
    return generateResponse(res, 200, true, 'Viewing requests fetched', data);
  } catch (error) { return sendViewingError(res, next, error); }
};

export const getViewingRequest = async (req, res, next) => {
  try {
    const data = await getViewingRequestService(req.params.id);
    return generateResponse(res, 200, true, 'Viewing request fetched', data);
  } catch (error) { return sendViewingError(res, next, error); }
};

export const updateViewingRequest = async (req, res, next) => {
  try {
    const data = await updateViewingRequestService(req.params.id, req.body);
    return generateResponse(res, 200, true, 'Viewing request updated', data);
  } catch (error) { return sendViewingError(res, next, error); }
};

// Slot booking was replaced by viewing requests (M8).
export const slotBookingRemoved = (req, res) =>
  generateResponse(res, 410, false, 'Booking a time slot is no longer available. Send a viewing request instead: POST /api/v1/appointments/request.', null);
