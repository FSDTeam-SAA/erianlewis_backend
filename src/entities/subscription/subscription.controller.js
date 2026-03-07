import { generateResponse } from "../../lib/responseFormate.js";
import { createSubscriptionCheckoutService } from "./subscription.service.js";

export const createSubscriptionCheckout = async (req, res) => {
  try {
    const userId = req.user._id;
    const planId = req.params.planId;

    const url = await createSubscriptionCheckoutService(userId, planId);
    return generateResponse(res, 200, true, "Checkout session created", { url });
  } catch (error) {
    if (error.message === "Plan not found")            return generateResponse(res, 404, false, error.message, null);
    if (error.message === "User not found")            return generateResponse(res, 404, false, error.message, null);
    if (error.message === "Selected plan is not active") return generateResponse(res, 400, false, error.message, null);
    return generateResponse(res, 500, false, error.message, null);
  }
};