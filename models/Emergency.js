
const mongoose = require('mongoose');

const emergencySchema = new mongoose.Schema({
  emergencyId: {
    type: String,
    unique: true
  },

  patient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  emt: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },

  ambulance: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Ambulance'
  },

  hospital: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Hospital'
  },

  type: {
    type: String,
    enum: [
      'cardiac_arrest', 'stroke', 'severe_bleeding', 'choking',
      'drowning', 'anaphylaxis',
      'trauma', 'road_accident', 'cardiac', 'breathing',
      'unconscious', 'seizure', 'obstetric', 'pediatric',
      'burns', 'poisoning', 'electrocution', 'assault',
      'fracture', 'fall', 'diabetic', 'mental_health',
      'eye_injury', 'animal_bite', 'heat_stroke', 'industrial',
      'abdominal_pain', 'allergic', 'headache', 'other'
    ],
    required: true
  },

  severity: {
    type: String,
    enum: ['critical', 'high', 'medium', 'low'],
    default: 'high'
  },

  status: {
    type: String,
    enum: [
      'pending',
      'dispatched',
      'enroute',
      'on_scene',
      'transporting',
      'at_hospital',
      'completed',
      'cancelled'
    ],
    default: 'pending'
  },

  // Patient location:
  // GPS requests have GeoJSON coordinates.
  // Manual requests can contain address/What3Words without coordinates.
  patientLocation: {
    type: {
      type: String,
      enum: ['Point']
    },

    coordinates: {
      type: [Number],
      default: undefined,
      validate: {
        validator: function (coordinates) {
          if (coordinates == null) return true;

          if (!Array.isArray(coordinates) || coordinates.length !== 2) {
            return false;
          }

          const [lng, lat] = coordinates;

          return (
            Number.isFinite(lng) &&
            Number.isFinite(lat) &&
            lng >= -180 &&
            lng <= 180 &&
            lat >= -90 &&
            lat <= 90
          );
        },
        message: 'Coordinates must be valid [longitude, latitude] values'
      }
    },

    address: {
      type: String,
      trim: true
    },

    what3words: {
      type: String,
      trim: true
    },

    county: {
      type: String,
      trim: true
    }
  },

  destinationLocation: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point'
    },

    coordinates: {
      type: [Number],
      default: undefined
    },

    address: String
  },

  description: {
    type: String,
    trim: true
  },

  triageNotes: String,
  aiTriageScore: Number,
  aiTriageSummary: String,

  responseTime: Number,
  totalTime: Number,

  timeline: [{
    status: String,

    timestamp: {
      type: Date,
      default: Date.now
    },

    note: String,

    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point'
      },

      coordinates: {
        type: [Number],
        default: undefined
      }
    }
  }],

  vitals: [{
    timestamp: Date,
    bp: String,
    pulse: Number,
    spo2: Number,
    temp: Number,
    gcs: Number,
    rrr: Number
  }],

  interventions: [String],
  medications: [String],

  oxygenUsed: {
    type: Number,
    default: 0
  },

  shaVerified: {
    type: Boolean,
    default: false
  },

  shaClaimId: String,

  shaClaimStatus: {
    type: String,
    enum: [
      'pending',
      'submitted',
      'approved',
      'rejected',
      'paid'
    ]
  },

  billingAmount: {
    type: Number,
    default: 0
  },

  paymentStatus: {
    type: String,
    enum: [
      'pending',
      'paid',
      'waived',
      'sha_covered'
    ],
    default: 'pending'
  },

  rating: {
    type: Number,
    min: 1,
    max: 5
  },

  feedback: String,

  isDeleted: {
    type: Boolean,
    default: false
  }

}, {
  timestamps: true
});


// ----------------------------------------------------
// INDEXES
// ----------------------------------------------------

// Only index emergencies that actually have GPS coordinates.
// Manual-location emergencies are excluded.
emergencySchema.index(
  { patientLocation: '2dsphere' },
  {
    partialFilterExpression: {
      'patientLocation.coordinates': { $exists: true }
    }
  }
);

emergencySchema.index({ status: 1 });
emergencySchema.index({ type: 1 });
emergencySchema.index({ severity: 1 });
emergencySchema.index({ patient: 1, createdAt: -1 });


// ----------------------------------------------------
// VALIDATION
// ----------------------------------------------------

emergencySchema.pre('validate', function (next) {
  const coordinates = this.patientLocation?.coordinates;

  if (coordinates && coordinates.length === 2) {
    this.patientLocation.type = 'Point';
  } else if (this.patientLocation) {
    // Do not create an incomplete GeoJSON Point.
    this.patientLocation.type = undefined;
    this.patientLocation.coordinates = undefined;
  }

  next();
});


// ----------------------------------------------------
// EMERGENCY ID GENERATION
// ----------------------------------------------------

emergencySchema.pre('save', function (next) {
  if (!this.emergencyId) {
    this.emergencyId =
      'EMS-' +
      Date.now() +
      '-' +
      Math.random().toString(36).substring(2, 6).toUpperCase();
  }

  next();
});


module.exports = mongoose.model('Emergency', emergencySchema);