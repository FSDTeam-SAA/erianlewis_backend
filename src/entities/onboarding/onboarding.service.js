import Onboarding from './onboarding.model.js';

const DEFAULT_STEPS = [
  {
    stepNumber: 1, key: 'role_selection', name: 'Role Selection',
    description: 'Choose a User Role', enabled: true, required: true,
    content: {
      title: 'Choose Your Plan', subtitle: 'How do you plan to use Alora?', body: '',
      roles: [
        { key: 'USER',     label: 'Tenant',           description: 'I am looking to rent or buy a property' },
        { key: 'LANDLORD', label: 'Private Landlord',  description: 'I own properties and want to rent them out' },
        { key: 'AGENT',    label: 'Real Estate Agent', description: 'I represent properties for sale or rent' },
      ],
    },
  },
  {
    stepNumber: 2, key: 'personal_information', name: 'Personal Information',
    description: 'Collect basic user details', enabled: true, required: false,
    content: { title: 'Tell us about yourself', subtitle: 'Fill in your basic details', body: '' },
  },
  {
    stepNumber: 3, key: 'identity_verification', name: 'Identity Verification',
    description: 'Select entity type (individual/business)', enabled: false, required: false,
    content: { title: 'Verify your identity', subtitle: 'Select your entity type', body: '' },
  },
  {
    stepNumber: 4, key: 'business_profile', name: 'Business Profile',
    description: 'Business details for agents and business landlords', enabled: true, required: true,
    content: { title: 'Business Profile', subtitle: 'Tell us a bit about your business so we can set up your account', body: '' },
  },
  {
    stepNumber: 5, key: 'plan_selection', name: 'Plan Selection',
    description: 'Pick a subscription plan', enabled: true, required: true,
    content: { title: 'Subscription', subtitle: 'Pick a plan for your landlord account', body: 'Adjust the number of properties to see the recommended plan.' },
  },
  {
    stepNumber: 6, key: 'first_property_listing', name: 'First Property Listing',
    description: 'Guide user to add their first listing', enabled: true, required: true,
    content: { title: 'First Property Listing', subtitle: 'We\'ll guide you through this in your dashboard', body: 'You can add your first property after completing onboarding.' },
  },
  {
    stepNumber: 7, key: 'completion', name: 'Completion',
    description: 'Finish onboarding', enabled: true, required: true,
    content: { title: 'You\'re all set!', subtitle: 'Your account is ready', body: 'Welcome aboard. You can now start managing your properties.' },
  },
];

const LOCKED_STEPS = ['role_selection', 'completion'];

const getOrCreate = async () => {
  let doc = await Onboarding.findOne({ singleton: true });
  if (!doc) doc = await Onboarding.create({ singleton: true, steps: DEFAULT_STEPS });
  return doc;
};


// ─── GET ─────────────────────────────────────

export const getOnboardingService = async () => {
  const doc = await (await getOrCreate()).populate('updatedBy', 'firstName lastName email');
  return doc;
};


// ─── UPDATE STEP CONFIG (enabled/required) ───

export const updateStepConfigService = async (adminId, stepKey, { enabled, required }) => {
  const doc = await getOrCreate();

  if (LOCKED_STEPS.includes(stepKey)) throw new Error('This step cannot be modified');

  const step = doc.steps.find(s => s.key === stepKey);
  if (!step) throw new Error('Step not found');

  if (enabled  !== undefined) step.enabled  = enabled;
  if (required !== undefined) step.required = required;

  doc.updatedBy = adminId;
  doc.markModified('steps');
  await doc.save();
  return doc.populate('updatedBy', 'firstName lastName email');
};


// ─── UPDATE STEP CONTENT (title/subtitle/body) ──

export const updateStepContentService = async (adminId, stepKey, { title, subtitle, body, roles }) => {
  const doc = await getOrCreate();

  const step = doc.steps.find(s => s.key === stepKey);
  if (!step) throw new Error('Step not found');

  if (!step.content) step.content = {};
  if (title    !== undefined) step.content.title    = title;
  if (subtitle !== undefined) step.content.subtitle = subtitle;
  if (body     !== undefined) step.content.body     = body;

  // only role_selection step has roles
  if (roles !== undefined && stepKey === 'role_selection') {
    step.content.roles = roles;
  }

  doc.updatedBy = adminId;
  doc.markModified('steps');
  await doc.save();
  return doc.populate('updatedBy', 'firstName lastName email');
};


// ─── UPDATE PREVIEW ROLE ─────────────────────

export const updatePreviewRoleService = async (adminId, previewRole) => {
  const validRoles = ['USER', 'LANDLORD', 'AGENT'];
  if (!validRoles.includes(previewRole)) throw new Error('Invalid preview role');

  const doc = await getOrCreate();
  doc.previewRole = previewRole;
  doc.updatedBy   = adminId;
  await doc.save();
  return doc.populate('updatedBy', 'firstName lastName email');
};


// ─── RESET TO DEFAULTS ───────────────────────

export const resetOnboardingService = async (adminId) => {
  const doc = await getOrCreate();
  doc.steps     = DEFAULT_STEPS;
  doc.updatedBy = adminId;
  doc.markModified('steps');
  await doc.save();
  return doc.populate('updatedBy', 'firstName lastName email');
};