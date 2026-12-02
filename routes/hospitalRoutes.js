
const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();

const Hospital = require('../models/Hospital');
const { findNearestHospitals } = require('../utils/gpsHelper');

// Supported filters
const FACILITY_CATEGORIES = [
  'hospital',
  'clinic',
  'dispensary',
  'health_centre',
  'medical_centre',
  'nursing_home',
  'maternity'
];

const HOSPITAL_LEVELS = [
  'level_2',
  'level_3',
  'level_4',
  'level_5',
  'level_6'
];

const HOSPITAL_TYPES = [
  'public',
  'private',
  'faith_based',
  'NGO'
];

const ALLOWED_CAPABILITIES = [
  'icu',
  'emergency',
  'surgery',
  'maternity',
  'bloodBank',
  'dialysis'
];

// Escape user input before using it in a regular expression.
const escapeRegex = (value) => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

// Build a safe case-insensitive search expression.
const buildRegex = (value) => ({
  $regex: escapeRegex(value.trim()),
  $options: 'i'
});

// Validate GeoJSON coordinates: [longitude, latitude].
const isValidCoordinates = (longitude, latitude) => {
  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    longitude >= -180 &&
    longitude <= 180 &&
    latitude >= -90 &&
    latitude <= 90
  );
};

// GET /api/hospitals
// Search, filter and paginate active healthcare facilities.
router.get('/', async (req, res, next) => {
  try {
    const {
      search,
      county,
      subCounty,
      category,
      level,
      type,
      shaEmpanelled,
      capability
    } = req.query;

    const currentPage = Math.max(
      1,
      parseInt(req.query.page, 10) || 1
    );

    const pageLimit = Math.min(
      100,
      Math.max(1, parseInt(req.query.limit, 10) || 20)
    );

    const query = {
      isActive: true
    };

    // General search
    if (typeof search === 'string' && search.trim()) {
      const searchRegex = buildRegex(search);

      query.$or = [
        { name: searchRegex },
        { county: searchRegex },
        { subCounty: searchRegex },
        { address: searchRegex },
        { registryRegistrationNumber: searchRegex },
        { registryFidCode: searchRegex },
        { registryFrCode: searchRegex }
      ];
    }

    // County filter
    if (typeof county === 'string' && county.trim()) {
      query.county = buildRegex(county);
    }

    // Subcounty filter
    if (typeof subCounty === 'string' && subCounty.trim()) {
      query.subCounty = buildRegex(subCounty);
    }

    // Facility category filter
    if (category !== undefined) {
      if (!FACILITY_CATEGORIES.includes(category)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid facility category.',
          allowedCategories: FACILITY_CATEGORIES
        });
      }

      query.facilityCategory = category;
    }

    // KEPH level filter
    if (level !== undefined) {
      if (!HOSPITAL_LEVELS.includes(level)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid KEPH level.',
          allowedLevels: HOSPITAL_LEVELS
        });
      }

      query.level = level;
    }

    // Ownership type filter
    if (type !== undefined) {
      if (!HOSPITAL_TYPES.includes(type)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid facility ownership type.',
          allowedTypes: HOSPITAL_TYPES
        });
      }

      query.type = type;
    }

    // SHA empanelment filter
    if (shaEmpanelled !== undefined) {
      if (!['true', 'false'].includes(shaEmpanelled)) {
        return res.status(400).json({
          success: false,
          message: 'shaEmpanelled must be true or false.'
        });
      }

      query.shaEmpanelled = shaEmpanelled === 'true';
    }

    // Capability filter
    if (capability !== undefined) {
      if (!ALLOWED_CAPABILITIES.includes(capability)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid capability filter.',
          allowedCapabilities: ALLOWED_CAPABILITIES
        });
      }

      query[`capabilities.${capability}`] = true;
    }

    const [hospitals, total] = await Promise.all([
      Hospital.find(query)
        .sort({ county: 1, name: 1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .lean(),

      Hospital.countDocuments(query)
    ]);

    return res.json({
      success: true,
      hospitals,
      total,
      page: currentPage,
      limit: pageLimit,
      pages: Math.ceil(total / pageLimit)
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/hospitals/categories
// Return active facility counts grouped by category.
router.get('/categories', async (req, res, next) => {
  try {
    const categories = await Hospital.aggregate([
      {
        $match: {
          isActive: true
        }
      },
      {
        $group: {
          _id: {
            $ifNull: ['$facilityCategory', 'hospital']
          },
          count: {
            $sum: 1
          }
        }
      },
      {
        $sort: {
          count: -1
        }
      }
    ]);

    return res.json({
      success: true,
      categories: categories.map((item) => ({
        category: item._id,
        count: item.count
      }))
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/hospitals/counties
// Return active facility counts grouped by county.
router.get('/counties', async (req, res, next) => {
  try {
    const counties = await Hospital.aggregate([
      {
        $match: {
          isActive: true
        }
      },
      {
        $group: {
          _id: {
            $ifNull: ['$county', 'Unknown']
          },
          count: {
            $sum: 1
          }
        }
      },
      {
        $sort: {
          _id: 1
        }
      }
    ]);

    return res.json({
      success: true,
      counties: counties.map((item) => ({
        county: item._id,
        count: item.count
      }))
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/hospitals/nearest
// Find nearby active healthcare facilities.
router.get('/nearest', async (req, res, next) => {
  try {
    const {
      lng,
      lat,
      radius = '100000',
      category
    } = req.query;

    if (lng === undefined || lat === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Longitude (lng) and latitude (lat) are required.'
      });
    }

    const longitude = Number(lng);
    const latitude = Number(lat);
    const searchRadius = Number(radius);

    if (!isValidCoordinates(longitude, latitude)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid GPS coordinates. Use valid longitude and latitude.'
      });
    }

    if (
      !Number.isFinite(searchRadius) ||
      searchRadius <= 0 ||
      searchRadius > 500000
    ) {
      return res.status(400).json({
        success: false,
        message: 'Radius must be greater than 0 and no more than 500000 meters.'
      });
    }

    if (
      category !== undefined &&
      !FACILITY_CATEGORIES.includes(category)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid facility category.',
        allowedCategories: FACILITY_CATEGORIES
      });
    }

    const nearestQuery = {
      isActive: true
    };

    if (category) {
      nearestQuery.facilityCategory = category;
    }

    const hospitals = await findNearestHospitals(
      Hospital,
      [longitude, latitude],
      searchRadius,
      20,
      nearestQuery
    );

    return res.json({
      success: true,
      hospitals,
      total: hospitals.length,
      radius: searchRadius
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/hospitals/:id
// Return an individual active healthcare facility.
router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid healthcare facility ID.'
      });
    }

    const hospital = await Hospital.findOne({
      _id: id,
      isActive: true
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: 'Active healthcare facility not found.'
      });
    }

    return res.json({
      success: true,
      hospital
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;