import Appointment, { Availability, BlockedDate } from './appointment.model.js';
import sendEmail from '../../lib/sendEmail.js';
import { createPaginationInfo } from '../../lib/pagination.js';

// ─────────────────────────────────────────────
// AVAILABILITY
// ─────────────────────────────────────────────

/**
 * Get weekly availability for an owner
 * Creates empty schedule if none exists yet
 */
export const getAvailabilityService = async (ownerId) => {
  let availability = await Availability.findOne({ owner: ownerId });

  if (!availability) {
    availability = await Availability.create({ owner: ownerId, schedule: {} });
  }

  return availability;
};


/**
 * Save full weekly schedule
 * Body: { schedule: { monday: [{start, end}], tuesday: [...], ... } }
 */
export const saveAvailabilityService = async (ownerId, schedule) => {
  const availability = await Availability.findOneAndUpdate(
    { owner: ownerId },
    { schedule },
    { new: true, upsert: true, runValidators: true }
  );
  return availability;
};


// ─────────────────────────────────────────────
// BLOCKED DATES
// ─────────────────────────────────────────────

export const getBlockedDatesService = async (ownerId) => {
  return BlockedDate.find({ owner: ownerId }).sort({ date: 1 });
};


export const addBlockedDateService = async (ownerId, { date, reason }) => {
  if (!date) throw new Error('Date is required');

  const d = new Date(date);
  if (isNaN(d.getTime())) throw new Error('Invalid date');

  // prevent duplicates
  const existing = await BlockedDate.findOne({ owner: ownerId, date: d });
  if (existing) throw new Error('This date is already blocked');

  return BlockedDate.create({ owner: ownerId, date: d, reason: reason || '' });
};


export const deleteBlockedDateService = async (ownerId, blockedDateId) => {
  const doc = await BlockedDate.findOne({ _id: blockedDateId, owner: ownerId });
  if (!doc) throw new Error('Blocked date not found');
  await BlockedDate.findByIdAndDelete(blockedDateId);
  return true;
};


// ─────────────────────────────────────────────
// APPOINTMENTS — owner views (unreachable since M8: owners cannot sign in).
// New viewing requests: viewingRequest.service.js
// ─────────────────────────────────────────────

/**
 * Get appointments for the logged-in owner (landlord/agent)
 */
export const getMyAppointmentsService = async (ownerId, { page = 1, limit = 10, status, date, propertyId }) => {
  const numericPage  = Number(page)  || 1;
  const numericLimit = Number(limit) || 10;

  const filter = { owner: ownerId };
  if (status)     filter.status   = status;
  if (propertyId) filter.property = propertyId;
  if (date) {
    const d = new Date(date);
    filter.date = {
      $gte: new Date(d.setHours(0, 0, 0, 0)),
      $lt:  new Date(d.setHours(23, 59, 59, 999)),
    };
  }

  const total = await Appointment.countDocuments(filter);
  const appointments = await Appointment.find(filter)
    .populate('property', 'basicInformation.propertyTitle location.island')
    .populate('bookedBy', 'firstName lastName email')
    .sort({ date: 1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  // counts for dashboard cards
  const [allCount, pendingCount, confirmedCount, completedCount, cancelledCount] = await Promise.all([
    Appointment.countDocuments({ owner: ownerId }),
    Appointment.countDocuments({ owner: ownerId, status: 'pending' }),
    Appointment.countDocuments({ owner: ownerId, status: 'confirmed' }),
    Appointment.countDocuments({ owner: ownerId, status: 'completed' }),
    Appointment.countDocuments({ owner: ownerId, status: 'cancelled' }),
  ]);

  return {
    counts: {
      all:       allCount,
      pending:   pendingCount,
      confirmed: confirmedCount,
      completed: completedCount,
      cancelled: cancelledCount,
    },
    appointments,
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total),
  };
};


/**
 * Update appointment status (owner only)
 */
export const updateAppointmentStatusService = async (ownerId, appointmentId, status) => {
  const validStatuses = ['pending', 'confirmed', 'cancelled', 'completed'];
  if (!validStatuses.includes(status)) throw new Error('Invalid status');

  const appointment = await Appointment.findOne({ _id: appointmentId, owner: ownerId });
  if (!appointment) throw new Error('Appointment not found');

  appointment.status = status;
  await appointment.save();

  // Notify tenant via email
  sendEmail({
    to: appointment.email,
    subject: `Your appointment status has been updated`,
    html: `
      <h2>Appointment Update</h2>
      <p>Hi ${appointment.customerName},</p>
      <p>Your appointment status has been updated to: <strong>${status.toUpperCase()}</strong></p>
      <p><strong>Date:</strong> ${new Date(appointment.date).toDateString()}</p>
      <p><strong>Time:</strong> ${appointment.time}</p>
      ${status === 'confirmed' ? '<p>Please make sure to be on time.</p>' : ''}
      ${status === 'cancelled' ? '<p>We apologize for any inconvenience.</p>' : ''}
    `,
  }).catch(err => console.error('Appointment status email error:', err.message));

  return appointment;
};

/**
 * Delete appointment (owner only)
 */
export const deleteAppointmentService = async (ownerId, appointmentId) => {
  const appointment = await Appointment.findOne({ _id: appointmentId, owner: ownerId });
  if (!appointment) throw new Error('Appointment not found');
  await Appointment.findByIdAndDelete(appointmentId);
  return true;
};


/**
 * Admin — get all appointments
 */
export const getAllAppointmentsService = async ({ page = 1, limit = 10, status, date }) => {
  const numericPage  = Number(page)  || 1;
  const numericLimit = Number(limit) || 10;

  const filter = {};
  if (status) filter.status = status;
  if (date) {
    const d = new Date(date);
    filter.date = {
      $gte: new Date(d.setHours(0, 0, 0, 0)),
      $lt:  new Date(d.setHours(23, 59, 59, 999)),
    };
  }

  const total = await Appointment.countDocuments(filter);
  const appointments = await Appointment.find(filter)
    .populate('property', 'basicInformation.propertyTitle')
    .populate('owner',    'firstName lastName email role')
    .populate('bookedBy', 'firstName lastName email')
    .sort({ date: 1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  return { appointments, paginationInfo: createPaginationInfo(numericPage, numericLimit, total) };
};

