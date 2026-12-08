// Lists accounts still waiting for payment (accountStatus "pending_payment").
// Read-only. Payments now happen outside the platform, so these accounts are
// activated (or not) by an admin from the dashboard, after checking with the client.
//
//   node scripts/reportPendingPayment.js          # table
//   node scripts/reportPendingPayment.js --csv    # CSV to stdout
//   node scripts/reportPendingPayment.js --json
import { runReport, isMainModule } from './lib/report.js';

export const COLUMNS = ['id', 'email', 'name', 'role', 'entityType', 'plan', 'createdAt'];

export const buildPendingPaymentReport = async (db) => {
  const users = await db.collection('users')
    .find(
      { accountStatus: 'pending_payment', deletedAt: { $in: [null, undefined] } },
      { projection: { email: 1, firstName: 1, lastName: 1, role: 1, entityType: 1, subscription: 1, createdAt: 1 } },
    )
    .sort({ createdAt: 1 })
    .toArray();

  const planIds = [...new Set(users.map((u) => u.subscription?.planId).filter(Boolean).map(String))];
  const plans = planIds.length
    ? await db.collection('plans')
      .find({ _id: { $in: users.map((u) => u.subscription?.planId).filter(Boolean) } }, { projection: { name: 1, title: 1 } })
      .toArray()
    : [];
  const planName = new Map(plans.map((p) => [String(p._id), p.title || p.name]));

  return users.map((u) => ({
    id: String(u._id),
    email: u.email,
    name: [u.firstName, u.lastName].filter(Boolean).join(' '),
    role: u.role,
    entityType: u.entityType || '',
    plan: u.subscription?.planId ? planName.get(String(u.subscription.planId)) || String(u.subscription.planId) : '',
    createdAt: u.createdAt,
  }));
};

if (isMainModule(import.meta.url)) {
  runReport({
    title: 'Accounts with accountStatus "pending_payment"',
    build: buildPendingPaymentReport,
    columns: COLUMNS,
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
