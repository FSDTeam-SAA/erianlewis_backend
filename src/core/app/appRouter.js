import express from "express";
import authRoutes           from "../../entities/auth/auth.routes.js";
import userRoutes           from "../../entities/user/user.routes.js";
import islandRoutes         from "../../entities/island/island.routes.js";
import rentalPropertyRoutes from "../../entities/rentalProperty/rentalProperty.routes.js";
import planRoutes           from "../../entities/plan/plan.routes.js";
import subscriptionRoutes   from "../../entities/subscription/subscription.routes.js";
import appointmentRoutes    from "../../entities/appointment/appointment.routes.js";
import reviewRoutes         from "../../entities/review/review.routes.js";
import inquiryRoutes        from "../../entities/inquiry/inquiry.routes.js";
import securityFlagRoutes   from "../../entities/securityFlag/securityFlag.routes.js";
import settingsRoutes        from "../../entities/settings/settings.routes.js";
import onboardingRoutes      from "../../entities/onboarding/onboarding.routes.js";

const router = express.Router();

router.use("/v1/auth",authRoutes);
router.use("/v1/user",userRoutes);
router.use("/v1/islands",islandRoutes);
router.use("/v1/rental-properties",rentalPropertyRoutes);
router.use("/v1/plans",planRoutes);
router.use("/v1/subscription",subscriptionRoutes);
router.use("/v1/appointments", appointmentRoutes);
router.use("/v1/reviews",reviewRoutes);
router.use("/v1/inquiries", inquiryRoutes);
router.use("/v1/security-flags", securityFlagRoutes);
router.use("/v1/settings",settingsRoutes);
router.use("/v1/onboarding", onboardingRoutes);

export default router;
