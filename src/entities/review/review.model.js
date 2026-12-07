import mongoose from 'mongoose';
import auditPlugin from '../auditLog/auditLog.plugin.js';

const ReviewSchema = new mongoose.Schema({
  property: { type: mongoose.Schema.Types.ObjectId, ref: 'RentalProperty', required: true },
  user:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

  rating:  { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, default: '' },

  // admin can hide/show a review
  status: {
    type: String,
    enum: ['visible', 'hidden'],
    default: 'visible',
  },
}, { timestamps: true });

// one review per user per property
ReviewSchema.index({ property: 1, user: 1 }, { unique: true });

// Activity log: record every admin create / update / delete (moderation).
ReviewSchema.plugin(auditPlugin, {
  entityType: 'review',
  label: (doc) => {
    const comment = String(doc?.comment || '').trim();
    return `${doc?.rating ?? '?'}★${comment ? ` — ${comment.slice(0, 80)}` : ''}`;
  },
});

const Review = mongoose.model('Review', ReviewSchema);
export default Review;