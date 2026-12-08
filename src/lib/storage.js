import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import cloudinary, { cloudinaryUpload } from './cloudinaryUpload.js';

// File storage for uploaded images and documents.
//
//   STORAGE_DRIVER=cloudinary (default)  files go to Cloudinary, as before.
//   STORAGE_DRIVER=local                 files are kept in <backend>/uploads/<folder>/ and
//                                        served by the app at <SERVER_URL>/uploads/...
//
// Existing file URLs are never rewritten: a record keeps the URL it was saved with.
// removeFile() works for both kinds, whatever the current driver is.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOAD_ROOT = path.resolve(__dirname, '../../uploads');
const LOCAL_PREFIX = 'local/';
const SAFE_SEGMENT = /^[a-zA-Z0-9_-]+$/;
const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'ppt', 'pptx'];

export const getStorageDriver = () =>
  (String(process.env.STORAGE_DRIVER || 'cloudinary').trim().toLowerCase() === 'local' ? 'local' : 'cloudinary');

const serverUrl = () => String(process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');

const safeUnlink = (filePath) => {
  try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { /* already gone */ }
};

const extensionOf = (filePath, originalName) => {
  const ext = path.extname(originalName || filePath || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
  return ext.length > 1 && ext.length <= 6 ? ext : '';
};

const storeLocal = (filePath, { folder, publicId, originalName }) => {
  if (!SAFE_SEGMENT.test(folder) || !SAFE_SEGMENT.test(publicId)) throw new Error('Invalid storage path');
  const dir = path.join(UPLOAD_ROOT, folder);
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `${publicId}${extensionOf(filePath, originalName)}`;
  const target = path.join(dir, fileName);
  try {
    fs.renameSync(filePath, target);
  } catch {
    // e.g. temp file on another drive
    fs.copyFileSync(filePath, target);
    safeUnlink(filePath);
  }
  return {
    url: `${serverUrl()}/uploads/${folder}/${fileName}`,
    publicId: `${LOCAL_PREFIX}${folder}/${fileName}`,
    driver: 'local',
  };
};

/**
 * Stores an uploaded temp file (from multer) and removes the temp file.
 * Returns { url, publicId, driver }. Throws "File upload failed" when it cannot be stored.
 */
export const storeFile = async (filePath, { folder, publicId, originalName } = {}) => {
  if (getStorageDriver() === 'local') {
    try {
      return storeLocal(filePath, { folder, publicId, originalName });
    } catch (error) {
      safeUnlink(filePath);
      throw new Error('File upload failed', { cause: error });
    }
  }
  const result = await cloudinaryUpload(filePath, publicId, folder);
  if (!result || typeof result !== 'object' || !result.secure_url) throw new Error('File upload failed');
  return { url: result.secure_url, publicId: result.public_id, driver: 'cloudinary' };
};

/** Deletes a stored file. Never throws: a file that is already gone is fine. */
export const removeFile = async (publicId, { resourceType } = {}) => {
  if (!publicId) return;
  if (String(publicId).startsWith(LOCAL_PREFIX)) {
    const relative = String(publicId).slice(LOCAL_PREFIX.length);
    const target = path.resolve(UPLOAD_ROOT, relative);
    if (target.startsWith(UPLOAD_ROOT + path.sep)) safeUnlink(target);
    return;
  }
  const isRaw = resourceType === 'raw' || DOCUMENT_EXTENSIONS.some((ext) => String(publicId).toLowerCase().endsWith(`.${ext}`));
  try {
    await cloudinary.uploader.destroy(publicId, isRaw ? { resource_type: 'raw' } : undefined);
  } catch { /* Cloudinary unreachable or file already gone */ }
};

/**
 * The id removeFile() needs, for records that only kept the file URL
 * (profile images, PDFs). Local files: "local/<folder>/<file>". Cloudinary: "<folder>/<name>".
 */
export const publicIdFromUrl = (url) => {
  const value = String(url || '');
  if (!value) return '';
  const local = value.match(/\/uploads\/([a-zA-Z0-9_-]+\/[^/?#]+)$/);
  if (local && !value.includes('res.cloudinary.com')) return `${LOCAL_PREFIX}${local[1]}`;
  return value.split('/').slice(-2).join('/').split('.')[0];
};
