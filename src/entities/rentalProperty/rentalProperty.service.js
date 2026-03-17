import RentalProperty from "./rentalProperty.model.js";
import User from "../auth/auth.model.js";
import { createPaginationInfo } from "../../lib/pagination.js";
import cloudinary, { cloudinaryUpload } from "../../lib/cloudinaryUpload.js";
import RoleType from "../../lib/types.js";
import { createAuditLog } from "../auditLog/auditLog.helper.js";

const CLOUDINARY_FOLDER = "rental-properties";
const PAID_ROLES = [RoleType.LANDLORD, RoleType.AGENT];

const buildSearchFilter = (search, date) => {
  const filter = {};

  if (search) {
    filter.$or = [
      { "basicInformation.propertyTitle": { $regex: search, $options: "i" } },
      { "basicInformation.propertyType":  { $regex: search, $options: "i" } },
      { "location.cityTown":              { $regex: search, $options: "i" } },
    ];
  }

  if (date) {
    const start = new Date(date);
    const end   = new Date(date);
    end.setDate(end.getDate() + 1);
    filter.createdAt = { $gte: start, $lt: end };
  }

  return filter;
};

const uploadPhotos = async (files = []) => {
  if (!files.length) return [];

  const uploaded = [];
  for (const file of files) {
    const publicId = `rental-${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const res = await cloudinaryUpload(file.path, publicId, CLOUDINARY_FOLDER);
    if (!res || res === "file upload failed") throw new Error("Photo upload failed");
    uploaded.push({
      url:          res.secure_url,
      publicId:     res.public_id,
      originalName: file.originalname,
    });
  }
  return uploaded;
};

const deletePhotosByPublicIds = async (publicIds = []) => {
  for (const id of publicIds) {
    try { await cloudinary.uploader.destroy(id); } catch (_) {}
  }
};


export const createRentalProperty = async (payload, files, userId) => {
  if (!payload?.basicInformation?.propertyTitle)            throw new Error("Property title is required");
  if (!payload?.basicInformation?.propertyType)             throw new Error("Property type is required");
  if (payload?.basicInformation?.monthlyRent === undefined) throw new Error("Monthly rent is required");
  if (!payload?.basicInformation?.preferredCurrency)        throw new Error("Preferred currency is required");
  if (!payload?.location?.island)                           throw new Error("Island is required");

  // Plan limit check for LANDLORD / AGENT
  const user = await User.findById(userId).populate("subscription.planId");
  if (!user) throw new Error("User not found");

  if (PAID_ROLES.includes(user.role)) {
    const plan = user.subscription?.planId;
    if (!plan) throw new Error("No active plan found. Please subscribe to a plan first");

    if (plan.maxProperties !== null) {
      const currentCount = await RentalProperty.countDocuments({ createdBy: userId });
      if (currentCount >= plan.maxProperties) {
        throw new Error(
          `Property limit reached. Your ${plan.name} plan allows up to ${plan.maxProperties} properties. Please upgrade your plan to add more.`
        );
      }
    }
  }

  const photos = await uploadPhotos(files);
  const doc = await RentalProperty.create({ ...payload, photos, createdBy: userId });
  return doc;
};


/**
 * Get all rental properties
 * Filters: search, island, status, type, date, userId (for ?mine=true)
 */
export const getAllRentalProperties = async ({ page = 1, limit = 10, search, date, userId, island, status, type, listingType }) => {
  const numericPage  = Number(page)  || 1;
  const numericLimit = Number(limit) || 10;

  const filter = buildSearchFilter(search, date);

  if (userId)      filter.createdBy          = userId;
  if (island)      filter["location.island"] = island;
  if (status)      filter.status             = status;
  if (type)        filter["basicInformation.propertyType"] = { $regex: type, $options: "i" };
  if (listingType) filter.listingType        = listingType;

  const total = await RentalProperty.countDocuments(filter);

  const properties = await RentalProperty.find(filter)
    .populate("location.island", "name")
    .populate("createdBy", "firstName lastName email role")
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  return { properties, paginationInfo: createPaginationInfo(numericPage, numericLimit, total) };
};


/**
 * Get single property by ID — increments view count
 */
export const getRentalPropertyById = async (id) => {
  const property = await RentalProperty.findByIdAndUpdate(
    id,
    { $inc: { views: 1 } },
    { new: true }
  )
    .populate("location.island", "name")
    .populate("createdBy", "firstName lastName email role");

  if (!property) throw new Error("Rental property not found");
  return property;
};


export const updateRentalProperty = async ({ id, payload, files, replacePhotos = false, userId }) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

  if (userId && property.createdBy.toString() !== userId.toString()) {
    throw new Error("You are not authorized to update this property");
  }

  const newPhotos = await uploadPhotos(files || []);

  if (replacePhotos && newPhotos.length) {
    const oldPublicIds = (property.photos || []).map((p) => p.publicId);
    await deletePhotosByPublicIds(oldPublicIds);
    property.photos = newPhotos;
  } else if (newPhotos.length) {
    property.photos = [...(property.photos || []), ...newPhotos];
  }

  const deepMerge = (target, source) => {
    for (const key of Object.keys(source || {})) {
      const val = source[key];
      if (val && typeof val === "object" && !Array.isArray(val)) {
        target[key] = target[key] || {};
        deepMerge(target[key], val);
      } else {
        target[key] = val;
      }
    }
  };

  deepMerge(property, payload);
  await property.save();

  return RentalProperty.findById(id)
    .populate("location.island", "name")
    .populate("createdBy", "firstName lastName email role");
};


export const deleteRentalProperty = async (id, userId) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

  if (userId && property.createdBy.toString() !== userId.toString()) {
    throw new Error("You are not authorized to delete this property");
  }

  const publicIds = (property.photos || []).map((p) => p.publicId);
  await deletePhotosByPublicIds(publicIds);
  await RentalProperty.findByIdAndDelete(id);
  return true;
};


// ─────────────────────────────────────────────
// ADMIN ONLY
// ─────────────────────────────────────────────

/**
 * Admin — get all listings with filters: search, island, status, type
 */
export const adminGetAllListingsService = async ({ page = 1, limit = 10, search, island, status, type, date, listingType }) => {
  const numericPage  = Number(page)  || 1;
  const numericLimit = Number(limit) || 10;

  const filter = buildSearchFilter(search, date);

  if (island)      filter["location.island"] = island;
  if (status)      filter.status             = status;
  if (type)        filter["basicInformation.propertyType"] = { $regex: type, $options: "i" };
  if (listingType) filter.listingType        = listingType;

  const total = await RentalProperty.countDocuments(filter);

  const properties = await RentalProperty.find(filter)
    .populate("location.island", "name")
    .populate("createdBy", "firstName lastName email role profileImage")
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  return { properties, paginationInfo: createPaginationInfo(numericPage, numericLimit, total) };
};


/**
 * Admin — disable a listing
 */
export const disableListingService = async (id, adminId, adminEmail) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");
  if (property.status === "disabled") throw new Error("Property is already disabled");

  property.status = "disabled";
  await property.save();

  await createAuditLog({
    actor:   { userId: adminId, email: adminEmail, role: 'ADMIN' },
    action:  'listing_disabled',
    entity:  { type: 'property', id: id, label: property.basicInformation?.propertyTitle || '' },
    details: {},
  });

  return property;
};


/**
 * Admin — enable a listing
 */
export const enableListingService = async (id, adminId, adminEmail) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");
  if (property.status === "active") throw new Error("Property is already active");

  property.status = "active";
  await property.save();

  await createAuditLog({
    actor:   { userId: adminId, email: adminEmail, role: 'ADMIN' },
    action:  'listing_enabled',
    entity:  { type: 'property', id: id, label: property.basicInformation?.propertyTitle || '' },
    details: {},
  });

  return property;
};


/**
 * Admin — delete any listing
 */
export const adminDeleteListingService = async (id, adminId, adminEmail) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

  const publicIds = (property.photos || []).map((p) => p.publicId);
  await deletePhotosByPublicIds(publicIds);
  await RentalProperty.findByIdAndDelete(id);

  await createAuditLog({
    actor:   { userId: adminId, email: adminEmail, role: 'ADMIN' },
    action:  'listing_deleted',
    entity:  { type: 'property', id: id, label: property.basicInformation?.propertyTitle || '' },
    details: {},
  });

  return true;
};