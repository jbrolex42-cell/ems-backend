const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const toRad = (value) => (value * Math.PI) / 180;
const estimateETA = (distanceKm, vehicleType = 'ambulance') => {
  const speeds = {
    ambulance: 60,
    motorcycle: 45,
    air: 200,
    urban: 40,
    rural: 35 
  };
  const speed = speeds[vehicleType] || 60;
  return Math.ceil((distanceKm / speed) * 60);
};

const findNearestAmbulances = async (Ambulance, coordinates, maxDistance = 50000, limit = 5) => {
  return await Ambulance.find({
    status: 'available',
    isActive: true,
    location: {
      $near: {
        $geometry: {
          type: 'Point',
          coordinates: coordinates 
        },
        $maxDistance: maxDistance 
      }
    }
  })
  .populate('emt', 'firstName lastName phone')
  .limit(limit);
};

const findNearestHospitals = async (Hospital, coordinates, maxDistance = 100000, limit = 5) => {
  return await Hospital.find({
    isActive: true,
    location: {
      $near: {
        $geometry: {
          type: 'Point',
          coordinates: coordinates
        },
        $maxDistance: maxDistance
      }
    }
  }).limit(limit);
};

module.exports = { calculateDistance, estimateETA, findNearestAmbulances, findNearestHospitals };