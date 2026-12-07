// Lists AGENT accounts registered as a business (entityType "business").
// Read-only. These are not converted automatically: an admin decides whether each
// one is really an agency and changes its type when editing the profile.
//
//   node scripts/reportBusinessAgents.js          # table
//   node scripts/reportBusinessAgents.js --csv
//   node scripts/reportBusinessAgents.js --json
import { runReport, isMainModule } from './lib/report.js';

export const COLUMNS = ['id', 'email', 'name', 'businessName', 'accountStatus', 'listings', 'createdAt'];

export const buildBusinessAgentsReport = async (db) => {
  const agents = await db.collection('users')
    .find(
      { role: 'AGENT', entityType: 'business', deletedAt: { $in: [null, undefined] } },
      { projection: { email: 1, firstName: 1, lastName: 1, accountStatus: 1, 'business.businessName': 1, createdAt: 1 } },
    )
    .sort({ createdAt: 1 })
    .toArray();

  const counts = agents.length
    ? await db.collection('rentalproperties')
      .aggregate([
        { $match: { createdBy: { $in: agents.map((a) => a._id) } } },
        { $group: { _id: '$createdBy', n: { $sum: 1 } } },
      ])
      .toArray()
    : [];
  const listings = new Map(counts.map((c) => [String(c._id), c.n]));

  return agents.map((a) => ({
    id: String(a._id),
    email: a.email,
    name: [a.firstName, a.lastName].filter(Boolean).join(' '),
    businessName: a.business?.businessName || '',
    accountStatus: a.accountStatus || '',
    listings: listings.get(String(a._id)) || 0,
    createdAt: a.createdAt,
  }));
};

if (isMainModule(import.meta.url)) {
  runReport({
    title: 'AGENT accounts registered as a business',
    build: buildBusinessAgentsReport,
    columns: COLUMNS,
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
