import mongoose from "mongoose";
import RentalProperty from "./rentalProperty.model.js";
import User from "../auth/auth.model.js";
import Category from "../category/category.model.js";
import Island from "../island/island.model.js";
import { createPaginationInfo } from "../../lib/pagination.js";
import { storeFile, removeFile } from "../../lib/storage.js";
import { isAdminRole, OWNER_ROLES } from "../../lib/types.js";
import { buildUsdPriceRange } from "../../lib/exchangeRates.js";
import {
  resolveOwnerFilterIds,
  ownerSummary,
  OWNER_POPULATE_SELECT,
  OWNER_AGENCY_POPULATE,
} from "../ownerProfile/ownerProfile.service.js";

// createdBy with the fields needed for the `owner` summary (cards, property page).
const OWNER_POPULATE = { path: "createdBy", select: OWNER_POPULATE_SELECT, populate: OWNER_AGENCY_POPULATE };
const withOwner = (property) => {
  if (!property) return property;
  const json = typeof property.toJSON === "function" ? property.toJSON() : property;
  return { ...json, owner: ownerSummary(json.createdBy) };
};

// Owners are contacted through the Alora team only (M8): the public never gets an
// owner's email or phone. Admins still see them.
const hideOwnerContact = (listing) => {
  if (!listing?.createdBy || typeof listing.createdBy !== "object") return listing;
  const createdBy = { ...listing.createdBy };
  delete createdBy.email;
  delete createdBy.phone;
  return { ...listing, createdBy };
};

// About 1.1 km: enough for the area, not the house.
const approx = (value) => (typeof value === "number" ? Math.round(value * 100) / 100 : value);

// For listings with hideExactLocation, what the public may see of the location.
const maskLocation = (listing) => {
  if (!listing?.hideExactLocation) return listing;
  const islandName = listing.address?.island?.name;
  const area = [listing.address?.cityTown, islandName].filter(Boolean).join(", ");
  const location = { ...(listing.location || {}) };
  delete location.geo; // exact point
  return {
    ...listing,
    address: { ...(listing.address || {}), streetNumber: "" },
    location: { ...location, address: area, lat: approx(location.lat), lng: approx(location.lng), approximate: true },
  };
};
const canSeeExactLocation = (listing, viewerId, viewerRole) =>
  isAdminRole(viewerRole) || (viewerId && String(listing?.createdBy?._id || listing?.createdBy) === String(viewerId));

const PHOTO_FOLDER = "rental-properties";

const buildSearchFilter = async (search, date) => {
  const filter = {};

  if (search) {
    const matchingIslands = await Island.find({
      name: { $regex: search, $options: "i" },
    }).select("_id");

    filter.$or = [
      { "basicInformation.propertyTitle": { $regex: search, $options: "i" } },
      { "address.cityTown":               { $regex: search, $options: "i" } },
      { "address.streetNumber":           { $regex: search, $options: "i" } },
      { "location.address":               { $regex: search, $options: "i" } },
      ...(matchingIslands.length
        ? [{ "address.island": { $in: matchingIslands.map(island => island._id) } }]
        : []),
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

const resolveCategory = async (value) => {
  if (!value) throw new Error("Property type (category) is required");

  if (mongoose.Types.ObjectId.isValid(value)) {
    const byId = await Category.findById(value);
    if (byId) return byId;
  }

  const byName = await Category.findOne({
    name: { $regex: `^${value}$`, $options: "i" },
    status: "active",
  });
  if (byName) return byName;

  throw new Error("Category not found");
};

const tryResolveCategoryId = async (value) => {
  if (!value) return null;
  if (mongoose.Types.ObjectId.isValid(value)) return value;
  const byName = await Category.findOne({
    name: { $regex: `^${value}$`, $options: "i" },
    status: "active",
  }).select("_id");
  return byName?._id || null;
};

const uploadPhotos = async (files = []) => {
  if (!files.length) return [];

  const uploaded = [];
  for (const file of files) {
    const publicId = `rental-${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const res = await storeFile(file.path, { folder: PHOTO_FOLDER, publicId, originalName: file.originalname })
      .catch(() => { throw new Error("Photo upload failed"); });
    uploaded.push({
      url:          res.url,
      publicId:     res.publicId,
      originalName: file.originalname,
    });
  }
  return uploaded;
};

const deletePhotosByPublicIds = async (publicIds = []) => {
  for (const id of publicIds) await removeFile(id);
};

/**
 * Build GeoJSON from lat/lng
 */
const buildGeoFromLatLng = (payload) => {
  if (!payload.location) {
    throw new Error("Location is required");
  }

  const { lat, lng, address } = payload.location;

  if (lat === undefined || lng === undefined) {
    throw new Error("Latitude and Longitude are required");
  }

  if (!address) {
    throw new Error("Location address is required");
  }

  payload.location.geo = {
    type: "Point",
    coordinates: [lng, lat], // MongoDB expects [lng, lat]
  };
};

/**
 * Create Rental Property
 */
export const createRentalProperty = async (payload, files, userId) => {
  /** ✅ Basic Validation */
  if (!payload?.basicInformation?.propertyTitle)
    throw new Error("Property title is required");

  if (!payload?.basicInformation?.propertyType)
    throw new Error("Property type is required");

  if (payload?.basicInformation?.monthlyRent === undefined)
    throw new Error("Monthly rent is required");

  payload.basicInformation.preferredCurrency =
    payload.basicInformation.preferredCurrency || "USD";

  if (!payload?.address?.island)
    throw new Error("Island is required");

  if (!payload?.location)
    throw new Error("Location is required");

  /** ✅ Resolve Category */
  const category = await resolveCategory(
    payload.basicInformation.propertyType
  );
  payload.basicInformation.propertyType = category._id;

  /** ✅ Build Geo Location */
  buildGeoFromLatLng(payload);

  /** ✅ Owner Validation: listings belong to a landlord, agency or agent */
  const user = await User.findOne({ _id: userId, deletedAt: null }).select("role");
  if (!user) throw new Error("User not found");
  if (!OWNER_ROLES.includes(user.role)) throw new Error("Listings can only belong to a landlord, agency or agent");

  /** ✅ Upload Photos */
  const photos = await uploadPhotos(files);

  /** ✅ Create Property */
  const doc = await RentalProperty.create({
    ...payload,
    photos,
    createdBy: userId,
    createdByRole: user.role || null,
  });

  return doc;
};

/**
 * Get all rental properties
 * Filters: search, island, status, type, date, userId (for ?mine=true)
 */
export const getAllRentalProperties = async ({
  page = 1, limit = 10, search, date, userId,
  island, status, type, listingType,
  minPrice, maxPrice, filterCurrency, bedrooms, bathrooms, petFriendly, amenities,
  userRole, owner,
}) => {
  const numericPage  = Number(page)  || 1;
  const numericLimit = Number(limit) || 10;

  const filter = await buildSearchFilter(search, date);

  if (island) filter["address.island"] = island;

  // ?owner=<slug or id>: one landlord / agent, or an agency with its agents
  if (owner && !userId) {
    const ownerIds = await resolveOwnerFilterIds(owner);
    if (!ownerIds) return { properties: [], paginationInfo: createPaginationInfo(numericPage, numericLimit, 0) };
    filter.createdBy = { $in: ownerIds };
  }

  if (isAdminRole(userRole)) {
    if (status) filter.status = status;
  } else if (userId) {
    filter.createdBy = userId;
    if (status) filter.status = status;
    else filter.status = { $in: ["active", "disabled", "draft"] };
  } else {
    filter.status = "active"; // public never sees draft or disabled
  }
  if (type) {
    const categoryId = await tryResolveCategoryId(type);
    if (!categoryId) return { properties: [], paginationInfo: createPaginationInfo(numericPage, numericLimit, 0) };
    filter["basicInformation.propertyType"] = categoryId;
  }
  if (listingType) filter.listingType       = listingType;

  const priceUsdRange = await buildUsdPriceRange({
    minPrice,
    maxPrice,
    filterCurrency,
  });

  if (priceUsdRange) {
    filter["basicInformation.priceUsd"] = priceUsdRange;
  }

  if (bedrooms) {
    const n = Number(bedrooms);
    filter["propertyDetails.bedrooms"] = n >= 5 ? { $gte: 5 } : n;
  }

  if (bathrooms) {
    const n = Number(bathrooms);
    filter["propertyDetails.bathrooms"] = n >= 5 ? { $gte: 5 } : n;
  }

  if (petFriendly === "true") {
    filter["rentalTerms.additional.petFriendly"] = true;
  }

  if (amenities) {
    const list = Array.isArray(amenities) ? amenities : amenities.split(",").map((a) => a.trim());
    filter["amenities.amenities"] = { $all: list };
  }

  const total = await RentalProperty.countDocuments(filter);

  const properties = await RentalProperty.find(filter)
    .populate("address.island", "name")
    .populate("basicInformation.propertyType", "name status")
    .populate(OWNER_POPULATE)
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  const exact = isAdminRole(userRole) || !!userId;
  const contact = isAdminRole(userRole) || !!userId;
  return {
    properties: properties.map(withOwner)
      .map((p) => (exact ? p : maskLocation(p)))
      .map((p) => (contact ? p : hideOwnerContact(p))),
    paginationInfo: createPaginationInfo(numericPage, numericLimit, total),
  };
};


/**
 * Get single property by ID — increments view count
 */
export const getRentalPropertyById = async (id, userId = null, userRole = null) => {
  const property = await RentalProperty.findByIdAndUpdate(
    id,
    { $inc: { views: 1 } },
    { new: true }
  )
    .populate("address.island", "name")
    .populate("basicInformation.propertyType", "name status")
    .populate({ ...OWNER_POPULATE, select: `${OWNER_POPULATE_SELECT} phone` });

  if (!property) throw new Error("Rental property not found");

  // block public/other users from seeing disabled listings; owner can still see their own
  if (property.status === "disabled") {
    const isOwner = userId && property.createdBy?._id?.toString() === userId.toString();
    if (!isOwner && !isAdminRole(userRole)) throw new Error("Rental property not found");
  }

  const result = withOwner(property);
  const visible = canSeeExactLocation(result, userId, userRole) ? result : maskLocation(result);
  return canSeeExactLocation(result, userId, userRole) ? visible : hideOwnerContact(visible);
};


// Fields an update may never set directly (owner changes go through the admin owner endpoint).
const PROTECTED_UPDATE_FIELDS = ["_id", "createdBy", "createdByRole", "photos", "views", "createdAt", "updatedAt", "__v", "removePhotos"];

export const updateRentalProperty = async ({ id, payload, files, replacePhotos = false, removePhotos = [], retainedPhotoUrls, userId, userRole }) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

  if (!isAdminRole(userRole) && userId && property.createdBy.toString() !== userId.toString()) {
    throw new Error("You are not authorized to update this property");
  }

  for (const field of PROTECTED_UPDATE_FIELDS) delete payload[field];
  // "disabled" is an admin decision: an owner can neither set it nor lift it.
  if (!isAdminRole(userRole) && payload.status !== undefined
    && (payload.status === "disabled" || property.status === "disabled")) {
    delete payload.status;
  }

  // Remove chosen photos (by publicId or url). retainedPhotoUrls is the opposite:
  // the photos to keep (sent by the website's owner form); every other photo goes.
  const toRemove = new Set((Array.isArray(removePhotos) ? removePhotos : []).map(String));
  if (Array.isArray(retainedPhotoUrls)) {
    const keep = new Set(retainedPhotoUrls.map(String));
    (property.photos || []).filter((p) => !keep.has(String(p.url))).forEach((p) => toRemove.add(String(p.publicId)));
  }
  if (toRemove.size) {
    const removed = (property.photos || []).filter((p) => toRemove.has(String(p.publicId)) || toRemove.has(String(p.url)));
    property.photos = (property.photos || []).filter((p) => !removed.includes(p));
    await deletePhotosByPublicIds(removed.map((p) => p.publicId));
  }

  const newPhotos = await uploadPhotos(files || []);

  if (replacePhotos && newPhotos.length) {
    const oldPublicIds = (property.photos || []).map((p) => p.publicId);
    await deletePhotosByPublicIds(oldPublicIds);
    property.photos = newPhotos;
  } else if (newPhotos.length) {
    property.photos = [...(property.photos || []), ...newPhotos];
  }

  if (payload?.basicInformation?.propertyType) {
    const category = await resolveCategory(payload.basicInformation.propertyType);
    payload.basicInformation.propertyType = category._id;
  }

  // Auto-build geo from lat/lng when the location is changed
  if (payload.location) buildGeoFromLatLng(payload);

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

  return withOwner(await RentalProperty.findById(id)
    .populate("address.island", "name")
    .populate("basicInformation.propertyType", "name status")
    .populate(OWNER_POPULATE));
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
export const adminGetAllListingsService = async ({
  page = 1, limit = 10, search, island, status, type, date, listingType, owner,
}) => {
  const numericPage  = Number(page)  || 1;
  const numericLimit = Number(limit) || 10;

  const filter = await buildSearchFilter(search, date);
  if (owner) {
    const ownerIds = await resolveOwnerFilterIds(owner);
    if (!ownerIds) return { properties: [], paginationInfo: createPaginationInfo(numericPage, numericLimit, 0) };
    filter.createdBy = { $in: ownerIds };
  }

  if (island)      filter["address.island"] = island;
  if (status)      filter.status            = status;
  if (type) {
    const categoryId = await tryResolveCategoryId(type);
    if (!categoryId) return { properties: [], paginationInfo: createPaginationInfo(numericPage, numericLimit, 0) };
    filter["basicInformation.propertyType"] = categoryId;
  }
  if (listingType) filter.listingType       = listingType;

  const total = await RentalProperty.countDocuments(filter);

  const properties = await RentalProperty.find(filter)
    .populate("address.island", "name")
    .populate("basicInformation.propertyType", "name status")
    .populate({ ...OWNER_POPULATE, select: `${OWNER_POPULATE_SELECT} profileImage` })
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  return { properties: properties.map(withOwner), paginationInfo: createPaginationInfo(numericPage, numericLimit, total) };
};


/**
 * Admin — move a listing to another landlord / agency / agent.
 */
export const changeListingOwnerService = async (id, ownerId) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new Error("Rental property not found");
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");
  if (!ownerId || !mongoose.Types.ObjectId.isValid(ownerId)) throw new Error("Owner not found");
  const owner = await User.findOne({ _id: ownerId, role: { $in: OWNER_ROLES }, deletedAt: null }).select("role");
  if (!owner) throw new Error("Owner not found");

  if (String(property.createdBy) !== String(owner._id)) {
    property.createdBy = owner._id;
    property.createdByRole = owner.role;
    await property.save(); // logged in the activity log (createdBy before / after)
  }

  return withOwner(await RentalProperty.findById(id)
    .populate("address.island", "name")
    .populate("basicInformation.propertyType", "name status")
    .populate(OWNER_POPULATE));
};


/**
 * Admin — disable a listing
 */
export const disableListingService = async (id) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");
  if (property.status === "disabled") throw new Error("Property is already disabled");

  property.status = "disabled";
  await property.save();

  return property;
};


/**
 * Admin — enable a listing
 */
export const enableListingService = async (id) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");
  if (property.status === "active") throw new Error("Property is already active");

  property.status = "active";
  await property.save();

  return property;
};


/**
 * Admin — delete any listing
 */
export const adminDeleteListingService = async (id) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

  const publicIds = (property.photos || []).map((p) => p.publicId);
  await deletePhotosByPublicIds(publicIds);
  await RentalProperty.findByIdAndDelete(id);

  return true;
};


export const getRentalPropertiesForMap = async ({
  search,
  date,
  userId,
  island,
  status,
  type,
  listingType,
  minPrice,
  maxPrice,
  filterCurrency,
  bedrooms,
  bathrooms,
  petFriendly,
  amenities,
  owner,
}) => {
  const filter = await buildSearchFilter(search, date);

  /** ✅ Filters */
  if (userId) filter.createdBy = userId;
  else if (owner) {
    const ownerIds = await resolveOwnerFilterIds(owner);
    if (!ownerIds) return { pins: [] };
    filter.createdBy = { $in: ownerIds };
  }
  if (island) filter["address.island"] = island;
  // owners can see all their own listings; public only sees active
  if (!userId) filter.status = "active";

  if (type) {
    const categoryId = await tryResolveCategoryId(type);
    if (!categoryId) return { pins: [] };
    filter["basicInformation.propertyType"] = categoryId;
  }

  if (listingType) filter.listingType = listingType;

  const priceUsdRange = await buildUsdPriceRange({
    minPrice,
    maxPrice,
    filterCurrency,
  });

  if (priceUsdRange) {
    filter["basicInformation.priceUsd"] = priceUsdRange;
  }

  if (bedrooms) {
    const n = Number(bedrooms);
    filter["propertyDetails.bedrooms"] = n >= 5 ? { $gte: 5 } : n;
  }

  if (bathrooms) {
    const n = Number(bathrooms);
    filter["propertyDetails.bathrooms"] = n >= 5 ? { $gte: 5 } : n;
  }

  if (petFriendly === "true") {
    filter["rentalTerms.additional.petFriendly"] = true;
  }

  if (amenities) {
    const list = Array.isArray(amenities)
      ? amenities
      : amenities.split(",").map((a) => a.trim());

    filter["amenities.amenities"] = { $all: list };
  }

  /** ✅ ONLY GEO-VALID PROPERTIES */
  filter["location.geo"] = { $exists: true };

  /** ✅ Query */
  const pins = await RentalProperty.find(filter)
    .select(
      "_id basicInformation.propertyTitle basicInformation.monthlyRent " +
        "basicInformation.preferredCurrency listingType " +
        "location address propertyDetails.bedrooms propertyDetails.bathrooms photos hideExactLocation createdBy"
    )
    .populate("address.island", "name")
    .lean();

  /** ✅ Transform Response */
  return {
    pins: pins.map((raw) => {
      const p = userId ? raw : maskLocation(raw);
      const coordinates = p.location?.geo?.coordinates || raw.location?.geo?.coordinates || [];
      const hidden = !userId && raw.hideExactLocation;

      return {
        _id: p._id,

        title: p.basicInformation?.propertyTitle,
        price: p.basicInformation?.monthlyRent,
        currency: p.basicInformation?.preferredCurrency,
        listingType: p.listingType,

        /** ✅ CLEAN LOCATION */
        location: {
          address: p.location?.address, // NEW FIELD USED
          lat: p.location?.lat ?? (hidden ? approx(coordinates[1]) : coordinates[1]) ?? null,
          lng: p.location?.lng ?? (hidden ? approx(coordinates[0]) : coordinates[0]) ?? null,
          approximate: !!hidden,
        },

        /** ✅ ADDRESS (MANUAL INPUT) */
        address: {
          street: p.address?.streetNumber,
          city: p.address?.cityTown,
          island: p.address?.island?.name,
        },

        bedrooms: p.propertyDetails?.bedrooms,
        bathrooms: p.propertyDetails?.bathrooms,

        thumbnail: p.photos?.[0]?.url ?? null,
      };
    }),
  };
};


/**
 * Admin — bulk disable listings
 */
export const bulkDisableListingsService = async (ids) => {
  if (!ids?.length) throw new Error('No listing IDs provided');
  const result = await RentalProperty.updateMany(
    { _id: { $in: ids }, status: { $ne: 'disabled' } },
    { $set: { status: 'disabled' } }
  );
  return { modifiedCount: result.modifiedCount };
};


/**
 * Admin — bulk enable listings
 */
export const bulkEnableListingsService = async (ids) => {
  if (!ids?.length) throw new Error('No listing IDs provided');
  const result = await RentalProperty.updateMany(
    { _id: { $in: ids }, status: { $ne: 'active' } },
    { $set: { status: 'active' } }
  );
  return { modifiedCount: result.modifiedCount };
};


/**
 * Admin — bulk delete listings
 */
export const bulkDeleteListingsService = async (ids) => {
  if (!ids?.length) throw new Error('No listing IDs provided');
  const result = await RentalProperty.deleteMany({ _id: { $in: ids } });
  return { deletedCount: result.deletedCount };
};