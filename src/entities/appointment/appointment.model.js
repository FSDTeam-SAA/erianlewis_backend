import mongoose from 'mongoose';
import auditPlugin from '../auditLog/auditLog.plugin.js';

// Single time slot e.g. { start: "09:00", end: "10:00" }
const TimeSlotSchema = new mongoose.Schema({
  start: { type: String, required: true }, // "09:00"
  end:   { type: String, required: true }, // "10:00"
}, { _id: false });


// Weekly availability and blocked dates — one doc per landlord/agent.
// Not used since M8 (viewings are arranged by the Alora team); kept so no data is lost.
const AvailabilitySchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  schedule: {
    sunday:    { type: [TimeSlotSchema], default: [] },
    monday:    { type: [TimeSlotSchema], default: [] },
    tuesday:   { type: [TimeSlotSchema], default: [] },
    wednesday: { type: [TimeSlotSchema], default: [] },
    thursday:  { type: [TimeSlotSchema], default: [] },
    friday:    { type: [TimeSlotSchema], default: [] },
    saturday:  { type: [TimeSlotSchema], default: [] },
  },
}, { timestamps: true });

export const Availability = mongoose.model('Availability', AvailabilitySchema);



const BlockedDateSchema = new mongoose.Schema({
  owner:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date:   { type: Date, required: true },
  reason: { type: String, default: '' },
}, { timestamps: true });

export const BlockedDate = mongoose.model('BlockedDate', BlockedDateSchema);


// Viewing statuses since M8: new → contacted → scheduled → completed / cancelled.
// 'pending' and 'confirmed' come from the old slot booking and are kept as stored;
// they read as 'new' and 'scheduled' (see viewingRequest.service.js).
export const VIEWING_STATUSES = Object.freeze(['new', 'contacted', 'scheduled', 'completed', 'cancelled']);
export const LEGACY_VIEWING_STATUSES = Object.freeze(['pending', 'confirmed']);
export const VIEWING_TIME_WINDOWS = Object.freeze([
  Object.freeze({ value: 'morning', label: 'Morning (8am – 12pm)' }),
  Object.freeze({ value: 'afternoon', label: 'Afternoon (12pm – 4pm)' }),
  Object.freeze({ value: 'evening', label: 'Evening (4pm – 7pm)' }),
]);

// A viewing request (called "appointment" in the code and database). Since M8 it is
// handled by the Alora team only; the listing owner is stored for reference but is
// never notified and cannot see it.
const AppointmentSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: 'RentalProperty', required: true },
  owner:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // listing owner, for reference


  bookedBy:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  customerName: { type: String, required: true },
  email:        { type: String, required: true },
  phone:        { type: String, default: '' },

  // Preferred date. Old slot bookings also have an exact `time` ("09:00");
  // viewing requests have a `timeWindow` instead.
  date:       { type: Date,   required: true },
  time:       { type: String, default: '' },
  timeWindow: { type: String, enum: [...VIEWING_TIME_WINDOWS.map((w) => w.value), null], default: null },
  notes:      { type: String, default: '' },

  status: {
    type: String,
    enum: [...VIEWING_STATUSES, ...LEGACY_VIEWING_STATUSES],
    default: 'new',
  },

  // Internal note for the Alora team (never shown to the renter or the owner).
  adminNote: { type: String, default: '', maxlength: 2000 },
}, { timestamps: true });

AppointmentSchema.index({ createdAt: -1 });
AppointmentSchema.index({ status: 1, date: 1 });

// Activity log: every admin change (status, note) is recorded.
AppointmentSchema.plugin(auditPlugin, {
  entityType: 'viewing_request',
  label: (doc) => {
    const day = doc?.date ? new Date(doc.date).toISOString().slice(0, 10) : '';
    return [doc?.customerName, day].filter(Boolean).join(' — ');
  },
});

const Appointment = mongoose.model('Appointment', AppointmentSchema);
export default Appointment;