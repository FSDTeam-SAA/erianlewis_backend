import Settings from './settings.model.js';
import cloudinary, { cloudinaryUpload } from '../../lib/cloudinaryUpload.js';
import { createAuditLog } from '../auditLog/auditLog.helper.js';

const getOrCreate = async () => {
  let doc = await Settings.findOne({ singleton: true });
  if (!doc) doc = await Settings.create({ singleton: true });
  return doc;
};

export const getSettingsService = async () => {
  const doc = await Settings.findOne({ singleton: true }).populate('updatedBy', 'firstName lastName email');
  return doc || await Settings.create({ singleton: true });
};

/**
 * Save all settings in one call
 * Accepts form-data with fields + optional PDF files
 */
export const saveSettingsService = async (adminId, body, files) => {
  const doc = await getOrCreate();

  // ─── Contact Support ─────────────────────
  if (body.contactSupport) {
    const cs = typeof body.contactSupport === 'string' ? JSON.parse(body.contactSupport) : body.contactSupport;
    doc.contactSupport = {
      phoneNumbers:   cs.phoneNumbers   || [],
      emailAddresses: cs.emailAddresses || [],
      isConfigured:   !!(cs.phoneNumbers?.length || cs.emailAddresses?.length),
    };
  }

  // ─── Social Links ─────────────────────────
  if (body.socialLinks) {
    const sl = typeof body.socialLinks === 'string' ? JSON.parse(body.socialLinks) : body.socialLinks;
    const allowed = ['facebook', 'instagram', 'tiktok', 'linkedin', 'youtube'];
    const updated = { isConfigured: false };
    for (const p of allowed) {
      updated[p] = { url: sl[p]?.url || '', enabled: sl[p]?.enabled ?? false };
      if (updated[p].url) updated.isConfigured = true;
    }
    doc.socialLinks = updated;
    doc.markModified('socialLinks');
  }

  // ─── Knowledge Base ───────────────────────
  if (body.knowledgeBase) {
    const kb = typeof body.knowledgeBase === 'string' ? JSON.parse(body.knowledgeBase) : body.knowledgeBase;
    doc.knowledgeBase = { url: kb.url || '', isConfigured: !!kb.url };
  }

  // ─── Legal Docs ───────────────────────────
  const legalSections = {
    termsOfService:       'termsOfService',
    privacyPolicy:        'privacyPolicy',
    licensingInformation: 'licensingInformation',
  };

  for (const [key, field] of Object.entries(legalSections)) {
    const pdfFile = files?.[`${key}Pdf`]?.[0];
    const textContent = body[`${key}Text`];

    if (pdfFile) {
      // delete old pdf
      if (doc[field]?.pdfPublicId) {
        await cloudinary.uploader.destroy(doc[field].pdfPublicId).catch(() => {});
      }
      const publicId = `legal-${key}-${Date.now()}`;
      const result = await cloudinaryUpload(pdfFile.path, publicId, 'legal-docs');
      if (!result?.url) throw new Error(`PDF upload failed for ${key}`);
      doc[field] = { content: '', pdfUrl: result.url, pdfPublicId: result.public_id, inputType: 'pdf', isConfigured: true };
      doc.markModified(field);
    } else if (textContent) {
      doc[field] = { content: textContent, pdfUrl: '', pdfPublicId: '', inputType: 'text', isConfigured: true };
      doc.markModified(field);
    }
  }

  doc.updatedBy = adminId;
  await doc.save();

  await createAuditLog({
    actor:   { userId: adminId, email: '', role: 'ADMIN' },
    action:  'config_updated',
    entity:  { type: 'platform_config', id: null, label: 'settings' },
    details: {},
  });

  return doc.populate('updatedBy', 'firstName lastName email');
};