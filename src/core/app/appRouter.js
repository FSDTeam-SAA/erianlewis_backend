import express from "express";

import authRoutes           from "../../entities/auth/auth.routes.js";
import userRoutes           from "../../entities/user/user.routes.js";
import islandRoutes         from "../../entities/island/island.routes.js";
import rentalPropertyRoutes from "../../entities/rentalProperty/rentalProperty.routes.js";
import planRoutes           from "../../entities/plan/plan.routes.js";
import subscriptionRoutes   from "../../entities/subscription/subscription.routes.js";
import { stripeWebhook }    from "../../entities/subscription/webhook.controller.js";

const router = express.Router();

// Stripe webhook — raw body required, must be before express.json
router.post("/v1/stripe-webhook", express.raw({ type: "application/json" }), stripeWebhook);

router.use("/v1/auth",              authRoutes);
router.use("/v1/user",              userRoutes);
router.use("/v1/islands",           islandRoutes);
router.use("/v1/rental-properties", rentalPropertyRoutes);
router.use("/v1/plans",             planRoutes);
router.use("/v1/subscription",      subscriptionRoutes);

export default router;