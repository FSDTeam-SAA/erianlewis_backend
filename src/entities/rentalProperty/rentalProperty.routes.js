import express from "express";
import {
  createRentalPropertyController,
  deleteRentalPropertyController,
  getAllRentalPropertiesController,
  getRentalPropertyByIdController,
  updateRentalPropertyController,
} from "./rentalProperty.controller.js";
import { upload } from "../../core/middlewares/multer.js";
import { verifyToken, adminMiddleware } from "../../core/middlewares/authMiddleware.js";

const router = express.Router();

// Public — anyone can browse properties
router.get("/",    getAllRentalPropertiesController);
router.get("/:id", getRentalPropertyByIdController);

// Protected — only LANDLORD / AGENT (fully active account)
router.post(  "/",    verifyToken, upload.array("photos", 10), createRentalPropertyController);
router.put(   "/:id", verifyToken, upload.array("photos", 10), updateRentalPropertyController);
router.delete("/:id", verifyToken,                             deleteRentalPropertyController);

export default router;