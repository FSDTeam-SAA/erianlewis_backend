import mongoose from "mongoose";

const { Schema } = mongoose;

export const CURRENCY_ENUM = ["AED", "AFN", "ALL", "AMD"];

/** 1) Basic Information */
const BasicInformationSchema = new Schema(
  {
    propertyTitle: { type: String, required: true, trim: true },
    details: { type: String, trim: true },
    propertyType: { type: String, required: true, trim: true },
    monthlyRent: { type: Number, required: true, min: 0 },
    preferredCurrency: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      enum: CURRENCY_ENUM,
    },
  },
  { _id: false }
);

/** 2) Location */
const LocationSchema = new Schema(
  {
    streetNumber: { type: String, trim: true },
    cityTown: { type: String, trim: true },
    island: { type: Schema.Types.ObjectId, ref: "Island", required: true },
  },
  { _id: false }
);

/** 3) Property Details (Residential + Commercial fields together) */
const PropertyDetailsSchema = new Schema(
  {
    // Residential
    bedrooms: { type: Number, min: 0, default: 0 },
    bathrooms: { type: Number, min: 0, default: 0 },
    squareFeet: { type: Number, min: 0, default: 0 },
    lotSizeSqFt: { type: Number, min: 0, default: 0 },
    yearBuilt: { type: Number, min: 0 },

    // IMPORTANT: keep parkingSpaces here (you want both)
    parkingSpaces: { type: Number, min: 0, default: 0 },

    // Commercial
    commercialPropertyType: { type: String, trim: true }, // dropdown
    totalBuildingSizeSqFt: { type: Number, min: 0, default: 0 },
    numberOfFloors: { type: Number, min: 0, default: 0 },
    numberOfUnitsSuites: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

/** 4) Rental Terms */
const RentalTermsSchema = new Schema(
  {
    leaseTerm: {
      monthToMonth: { type: Boolean, default: false },
      sixMonths: { type: Boolean, default: false },
      twelveMonths: { type: Boolean, default: false },
      other: { type: Boolean, default: false },
      otherText: { type: String, trim: true },
    },
    additional: {
      utilitiesIncluded: { type: Boolean, default: false },
      furnished: { type: Boolean, default: false },
      petFriendly: { type: Boolean, default: false },
    },
  },
  { _id: false }
);

/** 5) Amenities */
const AmenitiesSchema = new Schema(
  {
    amenities: { type: [String], default: [] },
    parkingType: { type: String, trim: true },
    hoaFeesMonthly: { type: Number, min: 0, default: 0 },

    // IMPORTANT: keep propertyTaxAmount here too
    propertyTaxAmount: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

/** 5.1) Property Features */
const PropertyFeaturesSchema = new Schema(
  {
    parkingAvailability: { type: String, trim: true }, // dropdown
    numberOfParkingSpaces: { type: Number, min: 0, default: 0 }, // keep this also
    elevator: { type: Boolean, default: false },
    loadingDock: { type: Boolean, default: false },

    accessibilityFeatures: { type: [String], default: [] },
    securityFeatures: { type: [String], default: [] },
  },
  { _id: false }
);

/** 5.2) Utilities & Infrastructure */
const UtilitiesInfrastructureSchema = new Schema(
  {
    electricityAvailability: { type: Boolean, default: false },
    waterAvailability: { type: Boolean, default: false },
    sewerOrSeptic: { type: Boolean, default: false },
    internetAvailability: { type: Boolean, default: false },
    backupPower: { type: Boolean, default: false },
  },
  { _id: false }
);

/** 6) Unit details */
const UnitDetailSchema = new Schema(
  {
    unitType: { type: String, required: true, trim: true },
    sqFt: { type: Number, min: 0, default: 0 },
    baseRent: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

/** 7) Photos */
const PhotoSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    originalName: { type: String },
  },
  { _id: false }
);

const RentalPropertySchema = new Schema(
  {
    basicInformation: { type: BasicInformationSchema, required: true },
    location: { type: LocationSchema, required: true },
    propertyDetails: { type: PropertyDetailsSchema, default: {} },
    rentalTerms: { type: RentalTermsSchema, default: {} },
    amenities: { type: AmenitiesSchema, default: {} },

    propertyFeatures: { type: PropertyFeaturesSchema, default: {} },
    utilitiesInfrastructure: { type: UtilitiesInfrastructureSchema, default: {} },

    // IMPORTANT: keep annual too
    propertyTaxAnnual: { type: Number, min: 0, default: 0 },

    unitDetails: { type: [UnitDetailSchema], default: [] },
    photos: { type: [PhotoSchema], default: [] },

    // owner — LANDLORD or AGENT who created this property
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    // rent or buy
    listingType: {
      type: String,
      enum: ['rent', 'buy'],
      default: 'rent',
      required: true,
    },

    // listing status
    status: {
      type: String,
      enum: ['active', 'disabled'],
      default: 'active',
    },

    // view count — incremented each time someone views the property
    views: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const RentalProperty =
  mongoose.models.RentalProperty ||
  mongoose.model("RentalProperty", RentalPropertySchema);

export default RentalProperty;