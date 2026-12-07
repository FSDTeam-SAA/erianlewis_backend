import User from '../auth/auth.model.js';
import RentalProperty from '../rentalProperty/rentalProperty.model.js';
import AuditLog from '../auditLog/auditLog.model.js';
import SecurityFlag from '../securityFlag/securityFlag.model.js';
import Island from '../island/island.model.js';
import RoleType, { OWNER_ROLES } from '../../lib/types.js';

// Platform overview for the admin dashboard home page.
// There are no plans, subscriptions or revenue on the platform any more
// (payments happen outside it), so none are reported here.
const NOT_DELETED = { deletedAt: null };

export const getCommandCentreService = async () => {
  const [
    totalTenants,
    totalLandlords,
    totalAgencies,
    totalAgents,
    totalListings,
    activeListings,
    totalIslands,
    totalSecurityFlags,
    unresolvedFlags,
    recentActivity,
    listingsByIsland,
    accountsByIsland,
  ] = await Promise.all([
    // accounts
    User.countDocuments({ ...NOT_DELETED, role: RoleType.USER }),
    User.countDocuments({ ...NOT_DELETED, role: RoleType.LANDLORD }),
    User.countDocuments({ ...NOT_DELETED, role: RoleType.AGENCY }),
    User.countDocuments({ ...NOT_DELETED, role: RoleType.AGENT }),

    // listings
    RentalProperty.countDocuments(),
    RentalProperty.countDocuments({ status: 'active' }),

    // islands
    Island.countDocuments(),

    // security
    SecurityFlag.countDocuments(),
    SecurityFlag.countDocuments({ resolved: false }),

    // recent activity — last 10 activity log entries (shown to the super admin only)
    AuditLog.find()
      .populate('actor.userId', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .limit(10),

    // listings by island
    RentalProperty.aggregate([
      { $match: { 'address.island': { $ne: null, $exists: true } } },
      { $group: { _id: '$address.island', count: { $sum: 1 } } },
      { $lookup: { from: 'islands', localField: '_id', foreignField: '_id', as: 'island' } },
      { $unwind: { path: '$island', preserveNullAndEmptyArrays: true } },
      { $project: { islandName: { $ifNull: ['$island.name', 'Unknown'] }, count: 1 } },
      { $sort: { count: -1 } },
    ]),

    // owner profiles (landlords, agencies, agents) by operating island
    User.aggregate([
      { $match: { ...NOT_DELETED, role: { $in: OWNER_ROLES } } },
      {
        $project: {
          locations: {
            $concatArrays: [
              { $ifNull: ['$individual.operatingLocations', []] },
              { $ifNull: ['$business.operatingLocations',  []] },
            ],
          },
        },
      },
      { $unwind: '$locations' },
      { $group: { _id: '$locations', count: { $sum: 1 } } },
      { $lookup: { from: 'islands', localField: '_id', foreignField: '_id', as: 'island' } },
      { $unwind: { path: '$island', preserveNullAndEmptyArrays: true } },
      { $project: { islandName: { $ifNull: ['$island.name', 'Unknown'] }, count: 1 } },
      { $sort: { count: -1 } },
    ]),
  ]);

  const totalAccounts = totalTenants + totalLandlords + totalAgencies + totalAgents;

  return {
    summary: {
      totalAccounts,
      totalListings,
      totalLocations:          totalIslands,
      totalSecurityFlags,
      unresolvedSecurityFlags: unresolvedFlags,
    },
    accounts: {
      total:     totalAccounts,
      tenants:   totalTenants,
      landlords: totalLandlords,
      agencies:  totalAgencies,
      agents:    totalAgents,
    },
    listings: {
      total:  totalListings,
      active: activeListings,
    },
    listingsByIsland,
    accountsByIsland,
    recentActivity,
  };
};
