
const Emergency = require('../models/Emergency');
const Ambulance = require('../models/Ambulance');
const Hospital = require('../models/Hospital');
const User = require('../models/User');

const { findNearestHospitals } = require('../utils/gpsHelper');
const { analyzeEmergency, getEquipmentNeeds } = require('../services/aiTriageService');
const { dispatchBestUnit } = require('../services/dispatchService');

const {
  notifyEmergencyConfirmed,
  notifyStatusChange,
  notifyEmergencyContacts,
  notifyEMTDispatch,
  notifyAdminCritical
} = require('../services/notificationService');

const { verifyBeneficiary } = require('../services/shaService');

const isValidCoordinates = (coordinates) => {
  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    return false;
  }

  const [lng, lat] = coordinates;

  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
};

const getSocket = (req) => req.app.get('io');

const getPatientName = (user) => {
  return [user?.firstName, user?.lastName]
    .filter(Boolean)
    .join(' ') || 'Patient';
};

const buildDispatchPayload = (emergency, patient, triage, equipmentNeeds) => ({
  emergencyId: emergency.emergencyId,
  emergencyDbId: emergency._id,
  patientLocation: emergency.patientLocation,
  patientName: getPatientName(patient),
  patientPhone: patient.phone,
  patientBloodGroup: patient.bloodGroup,
  type: triage.type,
  severity: triage.severity,
  guidance: triage.guidance,
  equipmentNeeds
});

const safeNotify = async (label, callback) => {
  try {
    await callback();
  } catch (error) {
    console.error(`${label} notification failed:`, error.message);
  }
};

const createEmergency = async (req, res, next) => {
  try {
    const {
      type,
      description,
      coordinates,
      address,
      what3words,
      county,
      severity
    } = req.body;

    if (!type || typeof type !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Please select an emergency type'
      });
    }

    if (!description || typeof description !== 'string' || !description.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please describe the emergency'
      });
    }

    const hasGPS = isValidCoordinates(coordinates);

    const cleanAddress = typeof address === 'string' ? address.trim() : '';
    const cleanWhat3Words = typeof what3words === 'string' ? what3words.trim() : '';
    const cleanCounty = typeof county === 'string' ? county.trim() : '';

    const hasManualLocation = Boolean(cleanAddress || cleanWhat3Words);

    if (!hasGPS && !hasManualLocation) {
      return res.status(400).json({
        success: false,
        message: 'Please provide GPS coordinates, an address, or a What3Words location'
      });
    }

    const validSeverities = ['critical', 'high', 'medium', 'low'];

    if (severity && !validSeverities.includes(severity)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid emergency severity'
      });
    }

    const triage = analyzeEmergency(description.trim(), type);
    const equipmentNeeds = getEquipmentNeeds(triage.type, triage.score);

    let shaData = null;

    const shaIdentifier = req.user.shaNumber || req.user.idNumber;

    if (shaIdentifier) {
      try {
        shaData = await verifyBeneficiary(
          shaIdentifier,
          req.user.shaNumber ? 'sha_number' : 'national_id'
        );
      } catch (error) {
        console.error('SHA verification failed:', error.message);
      }
    }

    const patientLocation = {
      ...(hasGPS
        ? {
            type: 'Point',
            coordinates
          }
        : {}),
      ...(cleanAddress ? { address: cleanAddress } : {}),
      ...(cleanWhat3Words ? { what3words: cleanWhat3Words } : {}),
      ...(cleanCounty ? { county: cleanCounty } : {})
    };

    const emergency = await Emergency.create({
      patient: req.user._id,
      type: triage.type,
      description: description.trim(),
      severity: severity || triage.severity,
      patientLocation,
      aiTriageScore: triage.score,
      aiTriageSummary:
        `AI triage: ${triage.type} | Score ${triage.score}/10 | Severity: ${triage.severity}`,
      shaVerified: shaData?.eligible || false,
      timeline: [{
        status: 'pending',
        note: hasGPS
          ? `Emergency received with GPS location. AI triage score: ${triage.score}/10`
          : `Emergency received with manual location. AI triage score: ${triage.score}/10`
      }]
    });

    const io = getSocket(req);

    let dispatchResult = null;
    let assignedEMT = null;
    let etaMinutes = null;

    if (hasGPS) {
      try {
        dispatchResult = await dispatchBestUnit(
          coordinates,
          triage.type,
          severity || triage.severity
        );
      } catch (error) {
        console.error('Ambulance dispatch failed:', error.message);
      }
    }

    if (dispatchResult?.ambulance) {
      const ambulance = dispatchResult.ambulance;

      assignedEMT = ambulance.emt || null;

      const parsedETA = Number(dispatchResult.eta);

      etaMinutes = Number.isFinite(parsedETA) ? parsedETA : null;

      if (ambulance._id) {
        await Ambulance.findByIdAndUpdate(
          ambulance._id,
          { status: 'dispatched' }
        );
      }

      emergency.ambulance = ambulance._id;
      emergency.emt = ambulance.emt;
      emergency.status = 'dispatched';

      emergency.timeline.push({
        status: 'dispatched',
        note: `${ambulance.type || 'Ambulance'} unit ${ambulance.registrationNumber || ''} dispatched${etaMinutes !== null ? `. ETA: ${etaMinutes} minutes` : ''}`
      });

      try {
        const nearbyHospitals = await findNearestHospitals(
          Hospital,
          coordinates,
          100000,
          5
        );

        const preferredHospital =
          nearbyHospitals.find(hospital => hospital.shaEmpanelled) ||
          nearbyHospitals[0];

        if (preferredHospital) {
          emergency.hospital = preferredHospital._id;

          if (isValidCoordinates(preferredHospital.location?.coordinates)) {
            emergency.destinationLocation = {
              type: 'Point',
              coordinates: preferredHospital.location.coordinates,
              address: preferredHospital.name
            };
          }
        }
      } catch (error) {
        console.error('Hospital search failed:', error.message);
      }

      await emergency.save();

    } else {
 
      try {

        assignedEMT = await User.findOneAndUpdate(
          {
            role: 'emt',
            status: 'available'
          },
          {
            $set: {
              status: 'available'
            }
          },
          {
            new: true,
            sort: { createdAt: 1 }
          }
        );

        if (assignedEMT) {
          emergency.emt = assignedEMT._id;
          emergency.status = 'dispatched';

          emergency.timeline.push({
            status: 'dispatched',
            note: hasGPS
              ? 'Assigned to an available EMT. No ambulance was available.'
              : 'Assigned to an available EMT. Patient provided a manual location.'
          });
        }

      } catch (error) {
        console.error('EMT assignment failed:', error.message);
      }

      await emergency.save();
    }

    if (assignedEMT) {
      await safeNotify('EMT dispatch', () =>
        notifyEMTDispatch(assignedEMT, emergency, req.user)
      );

      if (io) {
        io.to(`user_${assignedEMT._id}`).emit(
          'dispatch_assigned',
          buildDispatchPayload(
            emergency,
            req.user,
            triage,
            equipmentNeeds
          )
        );
      }
    }

    if ((severity || triage.severity) === 'critical') {
      await safeNotify('Critical admin', () =>
        notifyAdminCritical(emergency, req.user)
      );
    }

    await User.findByIdAndUpdate(
      req.user._id,
      { $inc: { totalEmergencies: 1 } }
    );

    await safeNotify('Emergency confirmation', () =>
      notifyEmergencyConfirmed(req.user, emergency, etaMinutes)
    );

    if (req.user.emergencyContacts?.length > 0) {
      await safeNotify('Emergency contacts', () =>
        notifyEmergencyContacts(
          req.user.emergencyContacts,
          req.user,
          emergency
        )
      );
    }

    if (io) {
      io.to('admin_room').emit('new_emergency', {
        emergencyId: emergency.emergencyId,
        type: triage.type,
        severity: severity || triage.severity,
        coordinates: hasGPS ? coordinates : null,
        address: cleanAddress || null,
        what3words: cleanWhat3Words || null,
        county: cleanCounty || null,
        patientName: getPatientName(req.user),
        status: emergency.status
      });
    }

    return res.status(201).json({
      success: true,

      message: assignedEMT
        ? 'Emergency received and responder assigned'
        : 'Emergency received. Waiting for responder assignment.',

      emergency,

      eta: etaMinutes,

      triage: {
        score: triage.score,
        severity: triage.severity,
        guidance: triage.guidance,
        confidence: triage.confidence
      },

      responder: dispatchResult?.ambulance
        ? {
            registration: dispatchResult.ambulance.registrationNumber,
            type: dispatchResult.ambulance.type,
            distanceKm: Number.isFinite(Number(dispatchResult.distance))
              ? Number(dispatchResult.distance).toFixed(1)
              : null
          }
        : assignedEMT
          ? {
              name: getPatientName(assignedEMT),
              type: 'EMT',
              distanceKm: null
            }
          : null,

      shaStatus: shaData
        ? {
            eligible: shaData.eligible,
            memberNumber: shaData.memberNumber
          }
        : null
    });

  } catch (error) {
    next(error);
  }
};

const getEmergency = async (req, res, next) => {
  try {
    const emergency = await Emergency.findById(req.params.id)
      .populate(
        'patient',
        'firstName lastName phone bloodGroup allergies medicalConditions shaNumber'
      )
      .populate('emt', 'firstName lastName phone')
      .populate('ambulance', 'registrationNumber type equipment')
      .populate('hospital', 'name address phone location capabilities');

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: 'Emergency not found'
      });
    }

    if (
      req.user.role === 'patient' &&
      emergency.patient?._id?.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    return res.json({
      success: true,
      emergency
    });

  } catch (error) {
    next(error);
  }
};

const updateStatus = async (req, res, next) => {
  try {
    const {
      status,
      note,
      coordinates,
      vitals,
      interventions
    } = req.body;

    const validStatuses = [
      'dispatched',
      'enroute',
      'on_scene',
      'transporting',
      'at_hospital',
      'completed',
      'cancelled'
    ];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status'
      });
    }

    const emergency = await Emergency.findById(req.params.id)
      .populate(
        'patient',
        'firstName lastName phone email emergencyContacts'
      );

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: 'Emergency not found'
      });
    }

    const oldStatus = emergency.status;

    emergency.status = status;

    emergency.timeline.push({
      status,
      note: note || `Status updated to ${status}`,
      location: isValidCoordinates(coordinates)
        ? {
            type: 'Point',
            coordinates
          }
        : undefined,
      timestamp: new Date()
    });

    if (vitals && status === 'on_scene') {
      emergency.vitals.push({
        ...vitals,
        timestamp: new Date()
      });
    }

    if (Array.isArray(interventions) && interventions.length > 0) {
      emergency.interventions = [
        ...new Set([
          ...(emergency.interventions || []),
          ...interventions
        ])
      ];
    }

    if (status === 'completed') {
      const dispatchedEntry = emergency.timeline.find(
        entry => entry.status === 'dispatched'
      );

      const onSceneEntry = emergency.timeline.find(
        entry => entry.status === 'on_scene'
      );

      if (dispatchedEntry && onSceneEntry) {
        emergency.responseTime = Math.round(
          (
            new Date(onSceneEntry.timestamp) -
            new Date(dispatchedEntry.timestamp)
          ) / 60000
        );
      }

      emergency.totalTime = Math.round(
        (Date.now() - new Date(emergency.createdAt).getTime()) / 60000
      );

      if (emergency.ambulance) {
        await Ambulance.findByIdAndUpdate(
          emergency.ambulance,
          {
            status: 'available',
            $inc: { totalTrips: 1 }
          }
        );
      }

      if (emergency.emt) {
        await User.findByIdAndUpdate(
          emergency.emt,
          { status: 'available' }
        );
      }
    }

    await emergency.save();

    if (emergency.patient) {
      await safeNotify('Status update', () =>
        notifyStatusChange(
          emergency.patient,
          emergency,
          status
        )
      );
    }

    const io = getSocket(req);

    if (io) {
      io.to(`emergency_${emergency._id}`).emit('status_update', {
        status,
        timestamp: new Date(),
        emergencyId: emergency.emergencyId
      });

      io.to('admin_room').emit('emergency_status_changed', {
        emergencyId: emergency.emergencyId,
        oldStatus,
        newStatus: status
      });
    }

    return res.json({
      success: true,
      emergency
    });

  } catch (error) {
    next(error);
  }
};

const getMyEmergencies = async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 10, 1),
      100
    );

    const query = {
      patient: req.user._id,
      isDeleted: false
    };

    if (req.query.status) {
      query.status = req.query.status;
    }

    const [emergencies, total] = await Promise.all([
      Emergency.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('emt', 'firstName lastName phone')
        .populate('hospital', 'name address'),

      Emergency.countDocuments(query)
    ]);

    return res.json({
      success: true,
      emergencies,
      total,
      page,
      pages: Math.ceil(total / limit),
      hasMore: page * limit < total
    });

  } catch (error) {
    next(error);
  }
};

const rateEmergency = async (req, res, next) => {
  try {
    const rating = Number(req.body.rating);
    const { feedback } = req.body;

    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({
        success: false,
        message: 'Rating must be between 1 and 5'
      });
    }

    const emergency = await Emergency.findOneAndUpdate(
      {
        _id: req.params.id,
        patient: req.user._id,
        status: 'completed'
      },
      {
        rating,
        feedback
      },
      {
        new: true,
        runValidators: true
      }
    );

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: 'Emergency not found or not completed'
      });
    }

    return res.json({
      success: true,
      message: 'Thank you for your feedback',
      emergency
    });

  } catch (error) {
    next(error);
  }
};

const getAITriage = async (req, res, next) => {
  try {
    const { description, type } = req.body;

    if (!description || !type) {
      return res.status(400).json({
        success: false,
        message: 'Description and emergency type are required'
      });
    }

    const triage = analyzeEmergency(description, type);

    return res.json({
      success: true,
      triage: {
        type: triage.type,
        score: triage.score,
        severity: triage.severity,
        confidence: triage.confidence,
        guidance: triage.guidance,
        keywords: triage.keywordsDetected
      }
    });

  } catch (error) {
    next(error);
  }
};

const shaVerify = async (req, res, next) => {
  try {
    const { identifier, idType } = req.body;

    if (!identifier || !idType) {
      return res.status(400).json({
        success: false,
        message: 'Identifier and ID type are required'
      });
    }

    const result = await verifyBeneficiary(identifier, idType);

    return res.json({
      success: true,
      sha: result
    });

  } catch (error) {
    next(error);
  }
};

const cancelEmergency = async (req, res, next) => {
  try {
    const { reason } = req.body;

    const emergency = await Emergency.findOne({
      _id: req.params.id,
      patient: req.user._id,
      status: { $in: ['pending', 'dispatched'] }
    });

    if (!emergency) {
      return res.status(404).json({
        success: false,
        message: 'Cannot cancel this emergency'
      });
    }

    emergency.status = 'cancelled';

    emergency.timeline.push({
      status: 'cancelled',
      note: reason || 'Cancelled by patient'
    });

    await emergency.save();

    if (emergency.ambulance) {
      await Ambulance.findByIdAndUpdate(
        emergency.ambulance,
        { status: 'available' }
      );
    }

    if (emergency.emt) {
      await User.findByIdAndUpdate(
        emergency.emt,
        { status: 'available' }
      );
    }

    const io = getSocket(req);

    if (io) {
      io.to(`emergency_${emergency._id}`).emit('status_update', {
        status: 'cancelled'
      });

      io.to('admin_room').emit('emergency_cancelled', {
        emergencyId: emergency.emergencyId,
        reason: reason || 'Cancelled by patient'
      });
    }

    return res.json({
      success: true,
      message: 'Emergency cancelled',
      emergency
    });

  } catch (error) {
    next(error);
  }
};

module.exports = {
  createEmergency,
  getEmergency,
  updateStatus,
  getMyEmergencies,
  rateEmergency,
  getAITriage,
  shaVerify,
  cancelEmergency
};