import mongoose from 'mongoose';

const StepSchema = new mongoose.Schema({
  stepNumber:  { type: Number, required: true },
  key:         { type: String, required: true },
  name:        { type: String, required: true },
  description: { type: String, default: '' },
  enabled:     { type: Boolean, default: true },
  required:    { type: Boolean, default: true },

  // editable content admin can change
  content: {
    title:    { type: String, default: '' },
    subtitle: { type: String, default: '' },
    body:     { type: String, default: '' }, // extra description/instructions
  },
}, { _id: false });

const OnboardingSchema = new mongoose.Schema({
  singleton:   { type: Boolean, default: true, unique: true },
  previewRole: { type: String, enum: ['USER', 'LANDLORD', 'AGENT'], default: 'LANDLORD' },
  steps:       { type: [StepSchema], default: [] },
  updatedBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

const Onboarding = mongoose.model('Onboarding', OnboardingSchema);
export default Onboarding;