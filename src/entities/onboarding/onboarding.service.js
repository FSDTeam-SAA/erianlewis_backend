import Onboarding from './onboarding.model.js';

// ─── Default Steps ────────────────────────────────────────────────────────────
const DEFAULT_STEPS = [
{
  stepNumber: 1,
  key: 'personal_information',
  name: 'Personal Information',
  description: 'Basic user details — same for all roles',
  enabled: true,
  required: true,
  visibleForRoles: [],
  content: {
    title: 'Tell us about yourself',
    subtitle: 'Fill in your basic details to get started',
    body: '',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        placeholder: 'Enter your first name',
        helperText: '',
        required: true,
        enabled: true,
      },
      {
        key: 'lastName',
        label: 'Last Name',
        placeholder: 'Enter your last name',
        helperText: '',
        required: true,
        enabled: true,
      },
      {
        key: 'phone',
        label: 'Phone Number',
        placeholder: 'Enter your phone number',
        helperText: '',
        required: false,
        enabled: true,
      },
      {
        key: 'email',
        label: 'Email Address',
        placeholder: 'Enter your email',
        helperText: '',
        required: true,
        enabled: true,
      },
      {
        key: 'password',
        label: 'Password',
        placeholder: 'Enter your password',
        helperText: '',
        required: true,
        enabled: true,
      },
      {
        key: 'confirmPassword',
        label: 'Confirm Password',
        placeholder: 'Re-enter your password',
        helperText: '',
        required: true,
        enabled: true,
      },
    ],
  },
},
  {
    stepNumber: 2,
    key: 'completion',
    name: 'Completion',
    description: 'Final onboarding step',
    enabled: true,
    required: true,
    visibleForRoles: [], // all roles
    content: {
      title: "You're all set!",
      subtitle: 'Your account is ready',
      body: 'Welcome aboard. You can now start exploring the platform.',
    },
  },
];


// Registration is for renters / buyers only. Older configs stored in the database
// may still hold the landlord / agent steps; they are kept but never served or edited.
export const RENTER_STEP_KEYS = Object.freeze(['personal_information', 'completion']);
const isRenterStep = (step) => RENTER_STEP_KEYS.includes(step.key);

const withRenterSteps = (doc) => {
  const obj = doc.toObject();
  return { ...obj, steps: (obj.steps || []).filter(isRenterStep) };
};

const findEditableStep = (doc, stepKey) => {
  const step = doc.steps.find((s) => s.key === stepKey);
  if (!step || !isRenterStep(step)) throw new Error('Step not found');
  return step;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const getOrCreate = async () => {
  let doc = await Onboarding.findOne({ singleton: true });
  if (!doc) {
    doc = await Onboarding.create({ singleton: true, steps: DEFAULT_STEPS });
  }
  return doc;
};

// ─── Public: get full onboarding config ───────────────────────────────────────
export const getOnboardingService = async () => {
  const doc = await getOrCreate();
  await doc.populate('updatedBy', 'firstName lastName email');
  return withRenterSteps(doc);
};

/**
 * Steps for the website's sign-up form. Only renters / buyers can register, so the
 * same enabled renter steps are returned whatever ?role= is sent.
 */
export const getOnboardingByRoleService = async () => {
  const doc = await getOrCreate();
  await doc.populate('updatedBy', 'firstName lastName email');
  const config = withRenterSteps(doc);
  return { ...config, steps: config.steps.filter((s) => s.enabled) };
};

// ─── Admin: update step content ───────────────────────────────────────────────
// In onboarding.service.js — updateStepContentService
export const updateStepContentService = async (
  adminId,
  stepKey,
  { title, subtitle, body, fields }
) => {
  const doc = await getOrCreate();
  const step = findEditableStep(doc, stepKey);

  if (!step.content) step.content = {};
  if (title    !== undefined) step.content.title    = title;
  if (subtitle !== undefined) step.content.subtitle = subtitle;
  if (body     !== undefined) step.content.body     = body;


  // Admin can update field labels, placeholders, helperText, required, enabled
  // but CANNOT add/remove fields (keys are fixed)
  if (fields !== undefined) {
    fields.forEach((incoming) => {
      const existing = step.content.fields.find((f) => f.key === incoming.key);
      if (existing) {
        if (incoming.label       !== undefined) existing.label       = incoming.label;
        if (incoming.placeholder !== undefined) existing.placeholder = incoming.placeholder;
        if (incoming.helperText  !== undefined) existing.helperText  = incoming.helperText;
        if (incoming.required    !== undefined) existing.required    = incoming.required;
        if (incoming.enabled     !== undefined) existing.enabled     = incoming.enabled;
      }
      // unknown keys are ignored — admin cannot inject new fields
    });
  }

  doc.updatedBy = adminId;
  doc.markModified('steps');
  await doc.save();
  await doc.populate('updatedBy', 'firstName lastName email');
  return withRenterSteps(doc);
};

// ─── Admin: toggle step enabled/disabled ─────────────────────────────────────
export const toggleStepService = async (adminId, stepKey, enabled) => {
  const doc = await getOrCreate();
  const step = findEditableStep(doc, stepKey);

  step.enabled = enabled;
  doc.updatedBy = adminId;
  doc.markModified('steps');
  await doc.save();
  await doc.populate('updatedBy', 'firstName lastName email');
  return withRenterSteps(doc);
};
