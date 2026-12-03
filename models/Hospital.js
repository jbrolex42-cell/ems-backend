const mongoose = require('mongoose');

const FACILITY_CATEGORIES = [
  'hospital',
  'clinic',
  'dispensary',
  'health_centre',
  'medical_centre',
  'nursing_home',
  'maternity'
];

const HOSPITAL_TYPES = [
  'public',
  'private',
  'faith_based',
  'NGO',
  'unknown'
];

const KEPH_LEVELS = [
  'level_2',
  'level_3',
  'level_4',
  'level_5',
  'level_6'
];

const REGISTRY_OPERATIONAL_STATUSES = [
  'ACTIVE',
  'INACTIVE',
  'CLOSED',
  'UNKNOWN',
  'DEC_CASE',
  'DEREGISTERED',
  'SUSPENDED'
];

const hospitalSchema = new mongoose.Schema(
  {
    // Basic facility information
    name: {
      type: String,
      required: true,
      trim: true
    },

    facilityCategory: {
      type: String,
      enum: FACILITY_CATEGORIES,
      default: 'hospital',
      index: true
    },

    type: {
      type: String,
      enum: HOSPITAL_TYPES,
      default: 'unknown'
    },

    // Normalized KEPH level.
    // Leave undefined when the registry does not provide a known level.
    level: {
      type: String,
      enum: KEPH_LEVELS,
      default: undefined
    },

    // Location and contact information
    county: {
      type: String,
      trim: true,
      default: 'Unknown',
      index: true
    },

    subCounty: {
      type: String,
      trim: true
    },

    address: {
      type: String,
      trim: true
    },

    phone: {
      type: String,
      trim: true
    },

    email: {
      type: String,
      trim: true,
      lowercase: true
    },

    // GeoJSON location.
    // Coordinates must be [longitude, latitude].
    // Omit this field when GPS coordinates are unavailable.
    location: {
      type: {
        type: String,
        enum: ['Point']
      },

      coordinates: {
        type: [Number],
        default: undefined,

        validate: {
          validator: function (coordinates) {
            if (coordinates === undefined) {
              return true;
            }

            return (
              Array.isArray(coordinates) &&
              coordinates.length === 2 &&
              coordinates.every(Number.isFinite) &&
              coordinates[0] >= -180 &&
              coordinates[0] <= 180 &&
              coordinates[1] >= -90 &&
              coordinates[1] <= 90
            );
          },

          message:
            'Coordinates must contain valid [longitude, latitude] values.'
        }
      }
    },

    // SHA information.
    // These fields are separate from the national registry identifiers.
    shaEmpanelled: {
      type: Boolean,
      default: false
    },

    shaFacilityCode: {
      type: String,
      trim: true
    },

    // Kenya national health facility registry identifiers
    registryRegistrationNumber: {
      type: String,
      trim: true
    },

    registryFidCode: {
      type: String,
      trim: true
    },

    registryFrCode: {
      type: String,
      trim: true
    },

    // Original registry classification and ownership
    registryFacilityType: {
      type: String,
      trim: true
    },

    registryKephLevel: {
      type: String,
      trim: true
    },

    registryOwnership: {
      type: String,
      trim: true
    },

    // Actual registry operational status.
    registryOperationalStatus: {
      type: String,
      enum: REGISTRY_OPERATIONAL_STATUSES,
      default: 'UNKNOWN',
      index: true
    },

    registryLicenseStatus: {
      type: String,
      trim: true
    },

    registryLicenseEndDate: {
      type: Date
    },

    // Facility capabilities.
    // Do not infer these from the facility category during import.
    capabilities: {
      icu: {
        type: Boolean,
        default: false
      },

      emergency: {
        type: Boolean,
        default: true
      },

      surgery: {
        type: Boolean,
        default: false
      },

      maternity: {
        type: Boolean,
        default: false
      },

      bloodBank: {
        type: Boolean,
        default: false
      },

      dialysis: {
        type: Boolean,
        default: false
      }
    },

    // Bed capacity information
    beds: {
      total: {
        type: Number,
        min: 0
      },

      emergency: {
        type: Number,
        min: 0
      },

      icu: {
        type: Number,
        min: 0
      },

      available: {
        type: Number,
        min: 0
      }
    },

    // Only confirmed ACTIVE registry facilities should be set to true
    // by the registry importer.
    isActive: {
      type: Boolean,
      default: false,
      index: true
    },

    // KMPDC licensing information
    kmpdc: {
      licenseNumber: {
        type: String,
        trim: true
      },

      expiryDate: {
        type: Date
      }
    }
  },
  {
    timestamps: true
  }
);

// Geospatial index for nearest-facility searches.
// Facilities without location coordinates can still be stored.
hospitalSchema.index({
  location: '2dsphere'
});

// Helpful indexes for directory filtering.
hospitalSchema.index({
  county: 1,
  facilityCategory: 1,
  isActive: 1
});

hospitalSchema.index({
  name: 1
});

// Export facility categories for reuse in other backend files.
hospitalSchema.statics.FACILITY_CATEGORIES = FACILITY_CATEGORIES;

module.exports = mongoose.model('Hospital', hospitalSchema);