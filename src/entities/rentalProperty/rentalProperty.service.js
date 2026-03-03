import RentalProperty from "./rentalProperty.model.js";
import { createPaginationInfo } from "../../lib/pagination.js";
import cloudinary, { cloudinaryUpload } from "../../lib/cloudinaryUpload.js";

const CLOUDINARY_FOLDER = "rental-properties";

const buildSearchFilter = (search, date) => {
  const filter = {};

  if (search) {
    filter.$or = [
      { "basicInformation.propertyTitle": { $regex: search, $options: "i" } },
      { "basicInformation.propertyType": { $regex: search, $options: "i" } },
      { "location.cityTown": { $regex: search, $options: "i" } },
    ];
  }

  if (date) {
    const start = new Date(date);
    const end = new Date(date);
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

    if (!res || res === "file upload failed") {
      throw new Error("Photo upload failed");
    }

    uploaded.push({
      url: res.secure_url,
      publicId: res.public_id,
      originalName: file.originalname,
    });
  }

  return uploaded;
};

const deletePhotosByPublicIds = async (publicIds = []) => {
  if (!publicIds.length) return;

  for (const id of publicIds) {
    try {
      await cloudinary.uploader.destroy(id);
    } catch (_) {}
  }
};

export const createRentalProperty = async (payload, files) => {
  if (!payload?.basicInformation?.propertyTitle) throw new Error("Property title is required");
  if (!payload?.basicInformation?.propertyType) throw new Error("Property type is required");
  if (payload?.basicInformation?.monthlyRent === undefined) throw new Error("Monthly rent is required");
  if (!payload?.basicInformation?.preferredCurrency) throw new Error("Preferred currency is required");
  if (!payload?.location?.island) throw new Error("Island is required");

  const photos = await uploadPhotos(files);

  const doc = await RentalProperty.create({
    ...payload,
    photos,
  });

  return doc;
};

export const getAllRentalProperties = async ({ page = 1, limit = 10, search, date }) => {
  const numericPage = Number(page) || 1;
  const numericLimit = Number(limit) || 10;

  const filter = buildSearchFilter(search, date);
  const total = await RentalProperty.countDocuments(filter);

  const properties = await RentalProperty.find(filter)
    .populate("location.island")
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  const paginationInfo = createPaginationInfo(numericPage, numericLimit, total);
  return { properties, paginationInfo };
};

export const getRentalPropertyById = async (id) => {
  const property = await RentalProperty.findById(id).populate("location.island");
  if (!property) throw new Error("Rental property not found");
  return property;
};

export const updateRentalProperty = async ({ id, payload, files, replacePhotos = false }) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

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
  return RentalProperty.findById(id).populate("location.island");
};

export const deleteRentalProperty = async (id) => {
  const property = await RentalProperty.findById(id);
  if (!property) throw new Error("Rental property not found");

  const publicIds = (property.photos || []).map((p) => p.publicId);
  await deletePhotosByPublicIds(publicIds);

  await RentalProperty.findByIdAndDelete(id);
  return true;
};