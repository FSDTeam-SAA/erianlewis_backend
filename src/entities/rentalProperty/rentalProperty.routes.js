import express from "express";
import {
  createRentalPropertyController,
  deleteRentalPropertyController,
  getAllRentalPropertiesController,
  getRentalPropertyByIdController,
  updateRentalPropertyController,
} from "./rentalProperty.controller.js";

import { upload } from "../../core/middlewares/multer.js";

const router = express.Router();

router.post("/", upload.array("photos", 10), createRentalPropertyController);
router.get("/", getAllRentalPropertiesController);
router.get("/:id", getRentalPropertyByIdController);
router.put("/:id", upload.array("photos", 10), updateRentalPropertyController);
router.delete("/:id", deleteRentalPropertyController);

export default router;
