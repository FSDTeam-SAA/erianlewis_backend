import { generateResponse } from "../../lib/responseFormate.js";
import {
  createRentalProperty,
  deleteRentalProperty,
  getAllRentalProperties,
  getRentalPropertyById,
  updateRentalProperty,
} from "./rentalProperty.service.js";

const parseBodyIfNeeded = (body) => {
  const parsed = { ...body };

  const maybeJsonFields = [
    "basicInformation",
    "location",
    "propertyDetails",
    "rentalTerms",
    "amenities",
    "propertyFeatures",
    "utilitiesInfrastructure",
    "unitDetails",
  ];

  for (const field of maybeJsonFields) {
    if (typeof parsed[field] === "string") {
      try {
        parsed[field] = JSON.parse(parsed[field]);
      } catch (_) {}
    }
  }

  // convert numeric strings if present
  if (parsed.propertyTaxAnnual !== undefined) {
    const n = Number(parsed.propertyTaxAnnual);
    parsed.propertyTaxAnnual = Number.isNaN(n) ? 0 : n;
  }

  return parsed;
};

export const createRentalPropertyController = async (req, res) => {
  try {
    const payload = parseBodyIfNeeded(req.body);
    const property = await createRentalProperty(payload, req.files || []);
    generateResponse(res, 201, true, "Rental property created successfully", property);
  } catch (error) {
    generateResponse(res, 400, false, error.message || "Failed to create rental property", null);
  }
};

export const getAllRentalPropertiesController = async (req, res) => {
  try {
    const { page, limit, search, date } = req.query;
    const { properties, paginationInfo } = await getAllRentalProperties({ page, limit, search, date });
    generateResponse(res, 200, true, "Rental properties fetched successfully", { properties, paginationInfo });
  } catch (error) {
    generateResponse(res, 500, false, "Failed to fetch rental properties", null);
  }
};

export const getRentalPropertyByIdController = async (req, res) => {
  try {
    const { id } = req.params;
    const property = await getRentalPropertyById(id);
    generateResponse(res, 200, true, "Rental property fetched successfully", property);
  } catch (error) {
    const status = error.message.includes("not found") ? 404 : 500;
    generateResponse(res, status, false, error.message || "Failed to fetch rental property", null);
  }
};

export const updateRentalPropertyController = async (req, res) => {
  try {
    const { id } = req.params;
    const replacePhotos = String(req.query.replacePhotos || "false") === "true";
    const payload = parseBodyIfNeeded(req.body);

    const property = await updateRentalProperty({
      id,
      payload,
      files: req.files || [],
      replacePhotos,
    });

    generateResponse(res, 200, true, "Rental property updated successfully", property);
  } catch (error) {
    const status = error.message.includes("not found") ? 404 : 400;
    generateResponse(res, status, false, error.message || "Failed to update rental property", null);
  }
};

export const deleteRentalPropertyController = async (req, res) => {
  try {
    const { id } = req.params;
    await deleteRentalProperty(id);
    generateResponse(res, 200, true, "Rental property deleted successfully", null);
  } catch (error) {
    const status = error.message.includes("not found") ? 404 : 500;
    generateResponse(res, status, false, error.message || "Failed to delete rental property", null);
  }
};