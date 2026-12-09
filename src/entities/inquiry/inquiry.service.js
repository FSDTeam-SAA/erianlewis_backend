import mongoose from 'mongoose';
import Inquiry from './inquiry.model.js';
import RentalProperty from '../rentalProperty/rentalProperty.model.js';
import sendEmail from '../../lib/sendEmail.js';
import { clientUrl } from '../../core/config/config.js';
import { escapeHtml, textToHtml, notifyAdmins } from '../../lib/adminNotifications.js';
import { getOwnerReplyTemplate } from '../../lib/emailTemplates.js';
import { createPaginationInfo } from '../../lib/pagination.js';
import { checkIfCaribbean } from '../../lib/ipLocation.js';

// ─────────────────────────────────────────────
// PUBLIC — Submit inquiry
// ─────────────────────────────────────────────

export const createInquiryService = async (payload, sentBy = null, ip = null) => {
  const { propertyId, fullName, email, phone, message } = payload;

  if (!propertyId) throw new Error('Property is required');
  if (!fullName)   throw new Error('Full name is required');
  if (!email)      throw new Error('Email is required');
  if (!message)    throw new Error('Message is required');

  const property = await RentalProperty.findById(propertyId).populate('address.island', 'name');
  if (!property) throw new Error('Property not found');

  // The owner is stored for reference only; inquiries go to the Alora team (M8).
  const landlordId = property.createdBy;
  if (!landlordId) throw new Error('Property has no owner assigned');

  // ── IP check — is the inquirer from the Caribbean? ──────────────────────
  const location = await checkIfCaribbean(ip);
  const isInternational = !location.isCaribbean;

  const inquiry = await Inquiry.create({
    property:            propertyId,
    landlord:            landlordId,
    sentBy:              sentBy || null,
    fullName,
    email,
    phone:               phone || '',
    message,
    isInternational,
    inquirerCountry:     location.country,
    inquirerCountryCode: location.countryCode,
  });

  const title = property.basicInformation?.propertyTitle || 'Property';
  const listingUrl = `${clientUrl}/${property.listingType === 'buy' ? 'buy' : 'rentals'}/${property._id}`;

  // ── Every inquiry goes to the Alora team only (M8): never to the owner ───
  notifyAdmins({
    subject: `${isInternational ? 'International inquiry' : 'New inquiry'} — ${title}`,
    html: `
      <h2>New inquiry</h2>
      <p><strong>Property:</strong> <a href="${escapeHtml(listingUrl)}">${escapeHtml(title)}</a></p>
      <p><strong>From:</strong> ${escapeHtml(fullName)} (${escapeHtml(email)})</p>
      <p><strong>Phone:</strong> ${escapeHtml(phone || 'not given')}</p>
      ${location.country ? `<p><strong>Country:</strong> ${escapeHtml(location.country)}${isInternational ? ' (outside the Caribbean)' : ''}</p>` : ''}
      <p><strong>Message:</strong><br/>${textToHtml(message)}</p>
      <p>Open <em>Inquiries</em> in the admin dashboard to reply.</p>
    `,
  });

  // ── Confirmation to the person who asked ─────────────────────────────────
  sendEmail({
    to:      email,
    subject: `We received your inquiry — ${title}`,
    html: `
      <h2>Hi ${escapeHtml(fullName)},</h2>
      <p>Thank you for your inquiry about <strong>${escapeHtml(title)}</strong>.</p>
      <p><strong>Your message:</strong><br/>${textToHtml(message)}</p>
      <hr/>
      <p>Our team will contact you as soon as possible.</p>
      <p>The Alora team</p>
    `,
  }).catch(err => console.error('Inquiry confirmation email error:', err.message));

  return inquiry;
};



// ─────────────────────────────────────────────
// LANDLORD / AGENT — View & reply to inquiries
// ─────────────────────────────────────────────

export const getLandlordInquiriesService = async (
  landlordId,
  { page = 1, limit = 10, status, propertyId }
) => {
  const numericPage = Number(page) || 1;
  const numericLimit = Number(limit) || 10;

  const filter = { landlord: landlordId };
  if (status) filter.status = status;
  if (propertyId) filter.property = propertyId;

  const total = await Inquiry.countDocuments(filter);

  const inquiries = await Inquiry.find(filter)
    .populate('property', 'basicInformation.propertyTitle location.island photos listingType')
    .populate('sentBy', 'firstName lastName email profileImage')
    .populate('replies.repliedBy', 'firstName lastName')
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  const [allCount, newCount, readCount, repliedCount] = await Promise.all([
    Inquiry.countDocuments({ landlord: landlordId }),
    Inquiry.countDocuments({ landlord: landlordId, status: 'new' }),
    Inquiry.countDocuments({ landlord: landlordId, status: 'read' }),
    Inquiry.countDocuments({ landlord: landlordId, status: 'replied' })
  ]);

  return {
    counts: { all: allCount, new: newCount, read: readCount, replied: repliedCount },
    inquiries,
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total)
  };
};

export const getLandlordInquiryByIdService = async (landlordId, inquiryId) => {
  const inquiry = await Inquiry.findOne({ _id: inquiryId, landlord: landlordId })
    .populate('property', 'basicInformation location photos listingType')
    .populate('sentBy', 'firstName lastName email profileImage')
    .populate('replies.repliedBy', 'firstName lastName email');

  if (!inquiry) throw new Error('Inquiry not found');
  return inquiry;
};

export const replyToInquiryService = async (landlordId, inquiryId, message, isAdmin = false) => {
  if (!message) throw new Error('Reply message is required');

  const query = isAdmin
    ? { _id: inquiryId }
    : { _id: inquiryId, landlord: landlordId };

  const inquiry = await Inquiry.findOne(query)
    .populate('property', 'basicInformation.propertyTitle');

  if (!inquiry) throw new Error('Inquiry not found');

  inquiry.replies.push({ message, repliedBy: landlordId });
  inquiry.status = 'replied';
  await inquiry.save();

  const propertyTitle = inquiry.property?.basicInformation?.propertyTitle || 'Property';

  // Replies come from the Alora team (M8); the owner's name is not shown.
  sendEmail({
    to: inquiry.email,
    subject: `Reply from the Alora team about ${propertyTitle}`,
    html: getOwnerReplyTemplate({
      senderName: escapeHtml(inquiry.fullName),
      ownerName: 'The Alora team',
      propertyTitle: escapeHtml(propertyTitle),
      replyMessage: textToHtml(message),
      originalMessage: textToHtml(inquiry.message)
    })
  }).catch(err => console.error('Inquiry reply email error:', err.message));

  return inquiry;
};

export const updateInquiryStatusService = async (landlordId, inquiryId, status) => {
  const validStatuses = ['new', 'read', 'replied', 'closed'];
  if (!validStatuses.includes(status)) throw new Error('Invalid status');

  const inquiry = await Inquiry.findOne({ _id: inquiryId, landlord: landlordId });
  if (!inquiry) throw new Error('Inquiry not found');

  inquiry.status = status;
  await inquiry.save();
  return inquiry;
};

// ─────────────────────────────────────────────
// ADMIN — All inquiries + internal notes
// ─────────────────────────────────────────────

export const adminGetAllInquiriesService = async ({ page = 1, limit = 10, status, propertyId, landlordId, search }) => {
  const numericPage = Math.max(Number(page) || 1, 1);
  const numericLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);

  const base = {};
  // ObjectIds are cast here because aggregate() (used for the counts) does not cast.
  if (propertyId && mongoose.Types.ObjectId.isValid(propertyId)) base.property = new mongoose.Types.ObjectId(String(propertyId));
  if (landlordId && mongoose.Types.ObjectId.isValid(landlordId)) base.landlord = new mongoose.Types.ObjectId(String(landlordId));
  const text = String(search || '').trim();
  if (text) {
    const regex = { $regex: text.slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const properties = await RentalProperty.find({ 'basicInformation.propertyTitle': regex }).select('_id').limit(200).lean();
    base.$or = [{ fullName: regex }, { email: regex }, { phone: regex }, { property: { $in: properties.map((p) => p._id) } }];
  }
  const filter = { ...base };
  if (status && INQUIRY_STATUSES.includes(status)) filter.status = status;

  const [total, grouped] = await Promise.all([
    Inquiry.countDocuments(filter),
    Inquiry.aggregate([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  const counts = { all: 0, ...Object.fromEntries(INQUIRY_STATUSES.map((s) => [s, 0])) };
  for (const row of grouped) {
    if (row._id in counts) counts[row._id] += row.count;
    counts.all += row.count;
  }

  const inquiries = await Inquiry.find(filter)
    .populate('property', 'basicInformation.propertyTitle location.island listingType')
    .populate('landlord', 'firstName lastName email role')
    .populate('sentBy', 'firstName lastName email')
    .populate('replies.repliedBy', 'firstName lastName')
    .populate('adminNotes.addedBy', 'firstName lastName')
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  return { inquiries, counts, paginationInfo: createPaginationInfo(numericPage, numericLimit, total) };
};

export const INQUIRY_STATUSES = Object.freeze(['new', 'read', 'replied', 'closed']);

// Admin status change (recorded in the activity log by the Inquiry audit plugin).
export const adminUpdateInquiryStatusService = async (inquiryId, status) => {
  if (!INQUIRY_STATUSES.includes(status)) throw new Error('Invalid status');
  if (!mongoose.Types.ObjectId.isValid(inquiryId)) throw new Error('Inquiry not found');
  const inquiry = await Inquiry.findById(inquiryId);
  if (!inquiry) throw new Error('Inquiry not found');
  if (inquiry.status !== status) {
    inquiry.status = status;
    await inquiry.save();
  }
  return inquiry;
};

export const adminGetInquiryByIdService = async (inquiryId) => {
  const inquiry = await Inquiry.findById(inquiryId)
    .populate('property', 'basicInformation location photos listingType')
    .populate('landlord', 'firstName lastName email role profileImage')
    .populate('sentBy', 'firstName lastName email profileImage')
    .populate('replies.repliedBy', 'firstName lastName email')
    .populate('adminNotes.addedBy', 'firstName lastName email');

  if (!inquiry) throw new Error('Inquiry not found');
  return inquiry;
};

export const addAdminNoteService = async (adminId, inquiryId, note) => {
  if (!note) throw new Error('Note is required');

  const inquiry = await Inquiry.findById(inquiryId);
  if (!inquiry) throw new Error('Inquiry not found');

  inquiry.adminNotes.push({ note, addedBy: adminId });
  await inquiry.save();

  return inquiry.adminNotes[inquiry.adminNotes.length - 1];
};

export const deleteAdminNoteService = async (adminId, inquiryId, noteId) => {
  const inquiry = await Inquiry.findById(inquiryId);
  if (!inquiry) throw new Error('Inquiry not found');

  const noteIndex = inquiry.adminNotes.findIndex(
    (n) => n._id.toString() === noteId && n.addedBy.toString() === adminId.toString()
  );
  if (noteIndex === -1) throw new Error('Note not found');

  inquiry.adminNotes.splice(noteIndex, 1);
  await inquiry.save();
  return true;
};

export const adminDeleteInquiryService = async (inquiryId) => {
  const inquiry = await Inquiry.findById(inquiryId);
  if (!inquiry) throw new Error('Inquiry not found');
  await Inquiry.findByIdAndDelete(inquiryId);
  return true;
};