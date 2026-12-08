import { generateResponse } from '../../lib/responseFormate.js';
import RoleType from '../../lib/types.js';
import { getCommandCentreService } from './commandCentre.service.js';

export const getCommandCentre = async (req, res, next) => {
  try {
    const data = await getCommandCentreService();
    // Recent activity comes from the activity log, which only the super admin may see.
    if (req.user?.role !== RoleType.SUPER_ADMIN) data.recentActivity = [];
    return generateResponse(res, 200, true, 'Command centre data fetched', data);
  } catch (error) { next(error); }
};
