const EARTH_RADIUS_KM = 6371;
const DEFAULT_HOSPITAL_RADIUS_METERS = 100000;
const DEFAULT_AMBULANCE_RADIUS_METERS = 50000;
const DEFAULT_NEAREST_LIMIT = 5;

// Convert degrees to radians.
const toRad = (degrees) => (degrees * Math.PI) / 180;

// Validate coordinates supplied as [longitude, latitude].
const isValidCoordinates = (coordinates) => {
  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    return false;
  }

  const [longitude, latitude] = coordinates;

  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    longitude >= -180 &&
    longitude <= 180 &&
    latitude >= -90 &&
    latitude <= 90
  );
};

// Calculate distance between two GPS points using the Haversine formula.
// Arguments are supplied in [latitude, longitude] order.
const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const values = [lat1, lon1, lat2, lon2];

  if (!values.every(Number.isFinite)) {
    throw new Error('All latitude and longitude values must be valid numbers.');
  }

  if (
    lat1 < -90 || lat1 > 90 ||
    lat2 < -90 || lat2 > 90 ||
    lon1 < -180 || lon1 > 180 ||
    lon2 < -180 || lon2 > 180
  ) {
    throw new Error('Invalid latitude or longitude range.');
  }

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) ** 2;

  const safeA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(safeA), Math.sqrt(1 - safeA));

  return EARTH_RADIUS_KM * c;
};

// Estimate travel time in minutes.
// This is an estimate, not live traffic-based routing.
const estimateETA = (distanceKm, vehicleType = 'ambulance') => {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new Error('Distance must be a non-negative number.');
  }

  const speeds = {
    ambulance: 60,
    motorcycle: 45,
    air: 200,
    urban: 40,
    rural: 35
  };

  const speed = speeds[vehicleType] || speeds.ambulance;

  return Math.ceil((distanceKm / speed) * 60);
};

// Find nearby available ambulances.
const findNearestAmbulances = async (
  Ambulance,
  coordinates,
  maxDistance = DEFAULT_AMBULANCE_RADIUS_METERS,
  limit = DEFAULT_NEAREST_LIMIT
) => {
  if (!isValidCoordinates(coordinates)) {
    throw new Error('Valid coordinates [longitude, latitude] are required.');
  }

  if (!Number.isFinite(maxDistance) || maxDistance <= 0) {
    throw new Error('Maximum distance must be a positive number.');
  }

  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error('Limit must be a positive integer.');
  }

  return Ambulance.find({
    status: 'available',
    isActive: true,
    location: {
      $near: {
        $geometry: {
          type: 'Point',
          coordinates
        },
        $maxDistance: maxDistance
      }
    }
  })
    .populate('emt', 'firstName lastName phone')
    .limit(limit);
};

// Find nearby active hospitals and healthcare facilities.
// Facilities without GPS coordinates remain available in the main directory,
// but cannot be included in geospatial searches.

const findNearestHospitals = async (
  Hospital,
  coordinates,
  maxDistance = 100000,
  limit = 5,
  additionalFilters = {}
) => {
  if (!isValidCoordinates(coordinates)) {
    throw new Error('Valid coordinates [longitude, latitude] are required.');
  }

  if (!Number.isFinite(maxDistance) || maxDistance <= 0) {
    throw new Error('Maximum distance must be a positive number.');
  }

  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error('Limit must be a positive integer.');
  }

  return Hospital.find({
    ...additionalFilters,
    isActive: true,
    location: {
      $near: {
        $geometry: {
          type: 'Point',
          coordinates
        },
        $maxDistance: maxDistance
      }
    }
  }).limit(limit);
};


module.exports = {
  calculateDistance,
  estimateETA,
  findNearestAmbulances,
  findNearestHospitals,
  isValidCoordinates
};