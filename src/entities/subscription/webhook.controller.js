import Stripe from 'stripe';
import Plan from '../plan/plan.model.js';
import User from '../auth/auth.model.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

/**
 * Stripe Webhook
 * Handles two cases:
 * 1. Registration payment  — user is pending_payment, activates account
 * 2. Subscription purchase — user is already active, updates their plan
 */
export const stripeWebhook = async (req, res) => {
  const sig = req.headers['stripe-signature'];

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error('Webhook signature failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type !== 'checkout.session.completed') {
    return res.status(200).send('Webhook received');
  }

  try {
    const session = event.data.object;
    const { userId, planId } = session.metadata || {};
    let { billingCycle } = session.metadata || {};

    if (!userId || !planId) {
      return res.status(400).send('Missing metadata in session');
    }

    const [user, plan] = await Promise.all([
      User.findById(userId),
      Plan.findById(planId),
    ]);

    if (!user) return res.status(400).send('User not found');
    if (!plan) return res.status(400).send('Plan not found');

    // Fallback: if billingCycle missing in metadata, use plan.billingCycle
    if (!billingCycle) {
      billingCycle = plan.billingCycle;
    }

    // Calculate subscription dates
    const startDate = new Date();
    let endDate = null;

    if (billingCycle === 'monthly') {
      endDate = new Date(startDate);
      endDate.setMonth(endDate.getMonth() + 1);
    } else if (billingCycle === 'yearly') {
      endDate = new Date(startDate);
      endDate.setFullYear(endDate.getFullYear() + 1);
    }

    // Update user — works for both registration and subscription upgrade
    user.accountStatus          = 'active';
    user.hasActiveSubscription  = true;
    user.subscription           = { planId, startDate, endDate };
    user.subscriptionExpireDate = endDate;
    user.stripeSessionId        = session.id;

    await user.save({ validateBeforeSave: false });

    console.log(`Account activated / subscription updated for user: ${userId}`);
    return res.status(200).send('Webhook received');

  } catch (error) {
    console.error('Webhook handler error:', error.message);
    return res.status(500).send(`Webhook handler error: ${error.message}`);
  }
};
