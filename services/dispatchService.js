
const Ambulance = require('../models/Ambulance');
const Emergency = require('../models/Emergency');
const User = require('../models/User');

// --------------------------------------------------
// DISTANCE AND ETA
// --------------------------------------------------

const haversineKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;

  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const isValidCoordinates = (coordinates) => {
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
};

const estimateETA = (distanceKm) => {
  if (!Number.isFinite(distanceKm)) return 20;

  // Average estimated urban ambulance speed.
  const speed = 40;

  return Math.max(1, Math.round((distanceKm / speed) * 60) + 5);
};

const getId = (value) => {
  if (!value) return null;

  return value._id
    ? value._id.toString()
    : value.toString();
};

// --------------------------------------------------
// AMBULANCE PREFERENCES
// --------------------------------------------------

const getPreferredTypes = (emergencyType, severity) => {
  if (severity === 'critical') {
    return ['advanced', 'air', 'basic'];
  }

  if (emergencyType === 'obstetric') {
    return ['neonatal', 'advanced', 'basic'];
  }

  if (emergencyType === 'pediatric') {
    return ['neonatal', 'advanced', 'basic'];
  }

  if (
    ['trauma', 'road_accident', 'cardiac_arrest', 'cardiac'].includes(
      emergencyType
    )
  ) {
    return ['advanced', 'air', 'basic'];
  }

  return ['advanced', 'basic', 'neonatal', 'bariatric', 'air'];
};

const calculateEquipmentScore = (ambulance, emergencyType) => {
  const equipment = (ambulance.equipment || []).map((item) =>
    String(item).toLowerCase().trim()
  );

  let score = 0;

  if (equipment.includes('oxygen')) score += 10;
  if (equipment.includes('defibrillator')) score += 10;
  if (equipment.includes('first aid kit')) score += 5;

  if (
    ['cardiac', 'cardiac_arrest'].includes(emergencyType) &&
    equipment.includes('ecg')
  ) {
    score += 15;
  }

  if (
    ['breathing', 'anaphylaxis', 'asthma'].includes(emergencyType) &&
    equipment.includes('ventilator')
  ) {
    score += 15;
  }

  return score;
};

// --------------------------------------------------
// EMT RESERVATION
// --------------------------------------------------

const reserveEMT = async (emtId) => {
  if (!emtId) return null;

  return User.findOneAndUpdate(
    {
      _id: emtId,
      role: 'emt',
      status: 'available',
      isActive: true
    },
    {
      $set: {
        status: 'on_call'
      }
    },
    {
      new: true,
      runValidators: true
    }
  ).select('_id firstName lastName phone status');
};

const reserveManualEMT = async () => {
  return User.findOneAndUpdate(
    {
      role: 'emt',
      status: 'available',
      isActive: true
    },
    {
      $set: {
        status: 'on_call'
      }
    },
    {
      new: true,
      sort: { createdAt: 1 },
      runValidators: true
    }
  ).select('_id firstName lastName phone status');
};

const releaseEMT = async (emtId) => {
  if (!emtId) return;

  await User.findOneAndUpdate(
    {
      _id: emtId,
      role: 'emt',
      status: 'on_call'
    },
    {
      $set: {
        status: 'available'
      }
    },
    {
      new: true,
      runValidators: true
    }
  );
};

// --------------------------------------------------
// AMBULANCE RESERVATION
// --------------------------------------------------

const reserveAmbulance = async (ambulanceId, emtId) => {
  return Ambulance.findOneAndUpdate(
    {
      _id: ambulanceId,
      isActive: true,
      status: 'available',
      emt: emtId
    },
    {
      $set: {
        status: 'dispatched'
      }
    },
    {
      new: true,
      runValidators: true
    }
  ).populate('emt', '_id firstName lastName phone status');
};

const releaseAmbulance = async (ambulanceId) => {
  if (!ambulanceId) return;

  await Ambulance.findOneAndUpdate(
    {
      _id: ambulanceId,
      status: {
        $in: ['dispatched', 'enroute', 'on_scene', 'transporting']
      }
    },
    {
      $set: {
        status: 'available'
      }
    },
    {
      runValidators: true
    }
  );
};

// --------------------------------------------------
// DISPATCH BEST UNIT
// --------------------------------------------------

const dispatchBestUnit = async (
  coordinates,
  emergencyType,
  severity
) => {
  if (!isValidCoordinates(coordinates)) {
    return null;
  }

  const [lng, lat] = coordinates;

  const preferredTypes = getPreferredTypes(
    emergencyType,
    severity
  );

  // Only active and available ambulances are considered.
  const candidates = await Ambulance.find({
    isActive: true,
    status: 'available',
    emt: {
      $exists: true,
      $ne: null
    }
  }).populate('emt', '_id firstName lastName phone status');

  const scored = candidates
    .filter((ambulance) => {
      return (
        ambulance.emt &&
        ambulance.emt.status === 'available' &&
        ambulance.emt.isActive !== false
      );
    })
    .map((ambulance) => {
      const typeIndex = preferredTypes.indexOf(ambulance.type);

      const typeScore =
        typeIndex !== -1
          ? (preferredTypes.length - typeIndex) * 20
          : 0;

      const ambulanceCoordinates =
        ambulance.location?.coordinates;

      let distance = null;
      let distanceScore = 0;

      // The schema has a default Nairobi location. Only use
      // it as a distance if it is a valid configured location.
      if (
        isValidCoordinates(ambulanceCoordinates) &&
        ambulanceCoordinates[0] !== 0 &&
        ambulanceCoordinates[1] !== 0
      ) {
        const [ambLng, ambLat] = ambulanceCoordinates;

        distance = haversineKm(
          lat,
          lng,
          ambLat,
          ambLng
        );

        distanceScore = Math.max(0, 50 - distance * 2);
      }

      const equipmentScore = calculateEquipmentScore(
        ambulance,
        emergencyType
      );

      return {
        ambulance,
        distance,
        score: typeScore + distanceScore + equipmentScore
      };
    });

  scored.sort((a, b) => b.score - a.score);

  // Try candidates one at a time. Conditional updates
  // prevent the same EMT or ambulance being reserved twice.
  for (const candidate of scored) {
    const ambulance = candidate.ambulance;
    const emtId = getId(ambulance.emt);

    if (!emtId) continue;

    const reservedEMT = await reserveEMT(emtId);

    if (!reservedEMT) {
      continue;
    }

    const reservedAmbulance = await reserveAmbulance(
      ambulance._id,
      reservedEMT._id
    );

    if (!reservedAmbulance) {
      await releaseEMT(reservedEMT._id);
      continue;
    }

    return {
      ambulance: reservedAmbulance,
      eta: estimateETA(candidate.distance),
      distance: candidate.distance
    };
  }

  // ------------------------------------------------
  // MANUAL EMT FALLBACK
  // ------------------------------------------------

  // Reserve an EMT without an ambulance if no staffed
  // available ambulance could be reserved.
  const manualEMT = await reserveManualEMT();

  if (!manualEMT) {
    return null;
  }

  return {
    ambulance: {
      _id: null,
      emt: manualEMT,
      type: 'basic',
      registrationNumber: 'MANUAL'
    },
    eta: 20,
    distance: null
  };
};

// --------------------------------------------------
// REASSIGN DISPATCH
// --------------------------------------------------

const reassignDispatch = async (emergencyId) => {
  const emergency = await Emergency.findById(emergencyId)
    .populate('ambulance')
    .populate('emt');

  if (!emergency) {
    return null;
  }

  // Cannot calculate nearest ambulance without GPS.
  if (
    !isValidCoordinates(
      emergency.patientLocation?.coordinates
    )
  ) {
    return null;
  }

  const oldAmbulanceId = getId(emergency.ambulance);
  const oldEMTId = getId(emergency.emt);

  // Reserve the new assignment before releasing the old one.
  const result = await dispatchBestUnit(
    emergency.patientLocation.coordinates,
    emergency.type,
    emergency.severity
  );

  if (!result) {
    return null;
  }

  const newAmbulanceId = getId(result.ambulance?._id);
  const newEMTId = getId(result.ambulance?.emt);

  try {
    emergency.ambulance = newAmbulanceId || null;
    emergency.emt = newEMTId || null;

    emergency.timeline.push({
      status: 'dispatched',
      note: 'Emergency unit reassigned'
    });

    await emergency.save();

    if (
      oldAmbulanceId &&
      oldAmbulanceId !== newAmbulanceId
    ) {
      await releaseAmbulance(oldAmbulanceId);
    }

    if (
      oldEMTId &&
      oldEMTId !== newEMTId
    ) {
      await releaseEMT(oldEMTId);
    }

    return result;
  } catch (error) {
    // Release the new reservation if the emergency update fails.
    if (newAmbulanceId) {
      await releaseAmbulance(newAmbulanceId);
    }

    if (newEMTId) {
      await releaseEMT(newEMTId);
    }

    throw error;
  }
};

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
  dispatchBestUnit,
  reassignDispatch
};