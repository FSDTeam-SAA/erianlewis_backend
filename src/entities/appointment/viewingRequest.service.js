import mongoose from 'mongoose';
import Appointment, { VIEWING_STATUSES, VIEWING_TIME_WINDOWS } from './appointment.model.js';
import RentalProperty from '../rentalProperty/rentalProperty.model.js';
import sendEmail from '../../lib/sendEmail.js';
import { createPaginationInfo } from '../../lib/pagination.js';
import { clientUrl } from '../../core/config/config.js';
import { escapeHtml, textToHtml, notifyAdmins } from '../../lib/adminNotifications.js';

// Viewing requests (M8): a renter asks for a viewing with a preferred date and time
// window; the Alora team contacts them and arranges it. The listing owner is never
// notified and has no access. Stored in the existing `appointments` collection.

export class ViewingRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const OPEN_STATUSES = ['new', 'contacted', 'scheduled'];
const MAX_MESSAGE = 1000;
const MAX_PHONE = 40;
const MAX_NOTE = 2000;
const MAX_DAYS_AHEAD = 365;

// Old slot bookings keep their stored status; they read as the new pipeline.
const LEGACY_TO_STATUS = Object.freeze({ pending: 'new', confirmed: 'scheduled' });
const STORED_FOR_STATUS = Object.freeze({
  new: ['new', 'pending'],
  contacted: ['contacted'],
  scheduled: ['scheduled', 'confirmed'],
  completed: ['completed'],
  cancelled: ['cancelled'],
});
export const normalizeViewingStatus = (status) => LEGACY_TO_STATUS[status] || status;

const TIME_WINDOW_LABELS = Object.fromEntries(VIEWING_TIME_WINDOWS.map((w) => [w.value, w.label]));

const isObjectId = (id) => mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === String(id);
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "2026-12-20" → Date at 12:00 UTC, so the day is the same in every Caribbean time zone.
const parseDay = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return date.toISOString().slice(0, 10) === match[0] ? date : null;
};
const todayUtcNoon = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
};
const dayLabel = (date) => new Date(date).toLocaleDateString('en-US', {
  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
});

export const getViewingRequestOptions = () => ({
  statuses: VIEWING_STATUSES,
  timeWindows: VIEWING_TIME_WINDOWS,
});


// ── renter: request a viewing ────────────────────────────────────────────────

export const createViewingRequestService = async (user, body = {}) => {
  const { propertyId } = body;
  if (!propertyId || !isObjectId(propertyId)) throw new ViewingRequestError(400, 'Property is required');

  const date = parseDay(body.date);
  if (!date) throw new ViewingRequestError(400, 'Choose a preferred date');
  const today = todayUtcNoon();
  // One day of leeway for renters west of UTC late in the evening.
  if (date < new Date(today.getTime() - 864e5)) throw new ViewingRequestError(400, 'The preferred date is in the past');
  if (date > new Date(today.getTime() + MAX_DAYS_AHEAD * 864e5)) {
    throw new ViewingRequestError(400, 'Choose a date within the next 12 months');
  }

  const timeWindow = String(body.timeWindow || '');
  if (!TIME_WINDOW_LABELS[timeWindow]) throw new ViewingRequestError(400, 'Choose a preferred time');

  const message = String(body.message ?? '').trim();
  if (message.length > MAX_MESSAGE) throw new ViewingRequestError(400, `Message must be at most ${MAX_MESSAGE} characters`);
  const phone = String(body.phone ?? user.phone ?? '').trim().slice(0, MAX_PHONE);

  const property = await RentalProperty.findOne({ _id: propertyId, status: 'active' })
    .select('basicInformation.propertyTitle listingType createdBy');
  if (!property) throw new ViewingRequestError(404, 'Property not found');

  const open = await Appointment.exists({
    property: property._id,
    bookedBy: user._id,
    status: { $in: [...OPEN_STATUSES, 'pending', 'confirmed'] },
  });
  if (open) {
    throw new ViewingRequestError(409, 'You already have an open viewing request for this property. Our team will contact you.');
  }

  const customerName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.email;
  const request = await Appointment.create({
    property: property._id,
    owner: property.createdBy || null,
    bookedBy: user._id,
    customerName,
    email: user.email,
    phone,
    date,
    timeWindow,
    notes: message,
    status: 'new',
  });

  const title = property.basicInformation?.propertyTitle || 'Property';
  const when = `${dayLabel(date)}, ${TIME_WINDOW_LABELS[timeWindow]}`;
  const listingUrl = `${clientUrl}/${property.listingType === 'buy' ? 'buy' : 'rentals'}/${property._id}`;

  // To the Alora team only.
  notifyAdmins({
    subject: `New viewing request — ${title}`,
    html: `
      <h2>New viewing request</h2>
      <p><strong>Property:</strong> <a href="${escapeHtml(listingUrl)}">${escapeHtml(title)}</a></p>
      <p><strong>Preferred:</strong> ${escapeHtml(when)}</p>
      <p><strong>Renter:</strong> ${escapeHtml(customerName)} (${escapeHtml(user.email)})</p>
      <p><strong>Phone:</strong> ${escapeHtml(phone || 'not given')}</p>
      ${message ? `<p><strong>Message:</strong><br/>${textToHtml(message)}</p>` : ''}
      <p>Open <em>Viewing Requests</em> in the admin dashboard to follow it up.</p>
    `,
  });

  // Confirmation to the renter.
  sendEmail({
    to: user.email,
    subject: `We received your viewing request — ${title}`,
    html: `
      <h2>Hi ${escapeHtml(user.firstName || customerName)},</h2>
      <p>Thank you for your viewing request for <strong>${escapeHtml(title)}</strong>.</p>
      <p><strong>Your preferred time:</strong> ${escapeHtml(when)}</p>
      <p>Our team will contact you to confirm the viewing and share the exact address.</p>
      <p>The Alora team</p>
    `,
  }).catch((err) => console.error('Viewing request confirmation email error:', err.message));

  return {
    _id: request._id,
    property: { _id: property._id, title },
    date: request.date,
    timeWindow,
    status: 'new',
    createdAt: request.createdAt,
  };
};


// ── admin ────────────────────────────────────────────────────────────────────

const ADMIN_POPULATE = [
  { path: 'property', select: 'basicInformation.propertyTitle listingType status address.island hideExactLocation' },
  { path: 'owner', select: 'firstName lastName email phone role business.businessName entityType slug deletedAt' },
  { path: 'bookedBy', select: 'firstName lastName email phone' },
];

const ownerName = (owner) => {
  if (!owner || typeof owner !== 'object') return '';
  const business = owner.business?.businessName;
  if (business && (owner.role === 'AGENCY' || owner.entityType === 'business')) return business;
  return [owner.firstName, owner.lastName].filter(Boolean).join(' ');
};

export const toAdminViewingRequest = (doc) => {
  const property = doc.property && typeof doc.property === 'object' && doc.property._id ? doc.property : null;
  const owner = doc.owner && typeof doc.owner === 'object' && doc.owner._id ? doc.owner : null;
  return {
    _id: doc._id,
    status: normalizeViewingStatus(doc.status),
    storedStatus: doc.status,
    property: property
      ? { _id: property._id, title: property.basicInformation?.propertyTitle || '', listingType: property.listingType || null, status: property.status || null }
      : null,
    owner: owner
      ? { _id: owner._id, name: ownerName(owner), email: owner.email || '', phone: owner.phone || '', role: owner.role, deleted: !!owner.deletedAt }
      : null,
    renter: {
      _id: doc.bookedBy?._id || doc.bookedBy || null,
      name: doc.customerName,
      email: doc.email,
      phone: doc.phone || '',
    },
    date: doc.date,
    timeWindow: doc.timeWindow || null,
    // Exact time of an old slot booking ("09:00"); empty for viewing requests.
    time: doc.time || '',
    message: doc.notes || '',
    adminNote: doc.adminNote || '',
    // Old slot bookings were made before M8.
    source: doc.timeWindow ? 'viewing_request' : 'slot_booking',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

export const listViewingRequestsService = async ({
  page = 1, limit = 20, status, search, propertyId, from, to,
} = {}) => {
  const numericPage = Math.max(Number(page) || 1, 1);
  const numericLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);

  const filter = {};
  const and = [];
  // Cast here: aggregate() (used for the counts) does not cast ids.
  if (propertyId && isObjectId(propertyId)) filter.property = new mongoose.Types.ObjectId(String(propertyId));

  const fromDay = parseDay(from);
  const toDay = parseDay(to);
  if (fromDay || toDay) {
    filter.date = {};
    if (fromDay) filter.date.$gte = new Date(fromDay.getTime() - 12 * 3600e3);
    if (toDay) filter.date.$lte = new Date(toDay.getTime() + 12 * 3600e3 - 1);
  }

  const text = String(search || '').trim();
  if (text) {
    const regex = { $regex: escapeRegex(text.slice(0, 100)), $options: 'i' };
    const properties = await RentalProperty.find({ 'basicInformation.propertyTitle': regex }).select('_id').limit(200).lean();
    and.push({ $or: [{ customerName: regex }, { email: regex }, { phone: regex }, { property: { $in: properties.map((p) => p._id) } }] });
  }
  if (and.length) filter.$and = and;

  const listFilter = { ...filter };
  if (status && STORED_FOR_STATUS[status]) listFilter.status = { $in: STORED_FOR_STATUS[status] };

  const [total, docs, grouped] = await Promise.all([
    Appointment.countDocuments(listFilter),
    Appointment.find(listFilter)
      .populate(ADMIN_POPULATE)
      .sort({ createdAt: -1, _id: -1 })
      .skip((numericPage - 1) * numericLimit)
      .limit(numericLimit),
    Appointment.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);

  // Tab counts for the current search / listing / date filters.
  const counts = { all: 0, ...Object.fromEntries(VIEWING_STATUSES.map((s) => [s, 0])) };
  for (const row of grouped) {
    const key = normalizeViewingStatus(row._id);
    if (key in counts) counts[key] += row.count;
    counts.all += row.count;
  }

  return {
    viewingRequests: docs.map(toAdminViewingRequest),
    counts,
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total),
  };
};

export const getViewingRequestService = async (id) => {
  if (!isObjectId(id)) throw new ViewingRequestError(404, 'Viewing request not found');
  const doc = await Appointment.findById(id).populate(ADMIN_POPULATE);
  if (!doc) throw new ViewingRequestError(404, 'Viewing request not found');
  return toAdminViewingRequest(doc);
};

// Status and internal note. Each change is recorded in the activity log by the
// audit plugin on the Appointment model.
export const updateViewingRequestService = async (id, body = {}) => {
  if (!isObjectId(id)) throw new ViewingRequestError(404, 'Viewing request not found');
  const doc = await Appointment.findById(id);
  if (!doc) throw new ViewingRequestError(404, 'Viewing request not found');

  if (body.status === undefined && body.adminNote === undefined) {
    throw new ViewingRequestError(400, 'Nothing to update');
  }
  if (body.status !== undefined) {
    if (!VIEWING_STATUSES.includes(body.status)) {
      throw new ViewingRequestError(400, `Status must be one of: ${VIEWING_STATUSES.join(', ')}`);
    }
    // Leave an old 'pending' / 'confirmed' value alone when it already means the chosen status.
    if (normalizeViewingStatus(doc.status) !== body.status) doc.status = body.status;
  }
  if (body.adminNote !== undefined) {
    const note = String(body.adminNote ?? '').trim();
    if (note.length > MAX_NOTE) throw new ViewingRequestError(400, `Note must be at most ${MAX_NOTE} characters`);
    doc.adminNote = note;
  }

  await doc.save();
  return getViewingRequestService(doc._id);
};
