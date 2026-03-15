import { generateResponse } from '../../lib/responseFormate.js';
import { getSettingsService, saveSettingsService } from './settings.service.js';

export const getSettings = async (req, res, next) => {
  try {
    const data = await getSettingsService();
    return generateResponse(res, 200, true, 'Settings fetched', data);
  } catch (error) { next(error); }
};

export const saveSettings = async (req, res, next) => {
  try {
    const data = await saveSettingsService(req.user._id, req.body, req.files);
    return generateResponse(res, 200, true, 'Settings saved', data);
  } catch (error) {
    if (error.message.includes('PDF upload failed')) return generateResponse(res, 500, false, error.message, null);
    next(error);
  }
};