import express from "express";
import {
  createRentalPropertyController,
  deleteRentalPropertyController,
  getAllRentalPropertiesController,
  getRentalPropertyByIdController,
  updateRentalPropertyController,
  adminGetAllListingsController,
  disableListingController,
  enableListingController,
  adminDeleteListingController,
} from "./rentalProperty.controller.js";
import { upload } from "../../core/middlewares/multer.js";
import { verifyToken, adminMiddleware } from "../../core/middlewares/authMiddleware.js";

const router = express.Router();

// Admin — listings table with filters
router.get   ("/admin/all",            verifyToken, adminMiddleware, adminGetAllListingsController);
router.put ("/admin/:id/disable",    verifyToken, adminMiddleware, disableListingController);
router.put ("/admin/:id/enable",     verifyToken, adminMiddleware, enableListingController);
router.delete("/admin/:id",            verifyToken, adminMiddleware, adminDeleteListingController);

// Public — browse listings
// Filters: ?search=&island=&status=&type=&page=&limit=
router.get("/",    getAllRentalPropertiesController);
router.get("/:id", getRentalPropertyByIdController);

// Owner — create, update, delete own listings
router.post(  "/",    verifyToken, upload.array("photos", 10), createRentalPropertyController);
router.put(   "/:id", verifyToken, upload.array("photos", 10), updateRentalPropertyController);
router.delete("/:id", verifyToken,                             deleteRentalPropertyController);

export default router;