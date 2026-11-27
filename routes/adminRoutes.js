const express = require("express");

const router = express.Router();

const {
  getDashboardStats,
  getSystemHealth,
  broadcastMessage,
  getDonationStats,
  getAllDonations,
  getAdminDonation,
  getAllUsers,
  getSingleUser,
  updateUser,
  deleteUser,
  createAdmin,
  getAllEmergencies,
  getAdminEmergency,
  reassignAmbulance,
  getAmbulanceFleet,
  createAmbulance,
  updateAmbulanceLocation,
  getHospitals,
  createHospital,
  updateHospital,
  getMemberships,
  exportEmergencies,
} = require("../controllers/adminController");

const {
  protect,
} = require("../middleware/authMiddleware");

const {
  adminMiddleware,
} = require("../middleware/adminMiddleware");

router.use(
  protect,
  adminMiddleware
);

router.get(
  "/stats",
  getDashboardStats
);

router.get(
  "/system-health",
  getSystemHealth
);

router.post(
  "/broadcast",
  broadcastMessage
);

router.get(
  "/donations/stats",
  getDonationStats
);

router.get(
  "/donations",
  getAllDonations
);

router.get(
  "/donations/:id",
  getAdminDonation
);

router.get(
  "/users",
  getAllUsers
);

router.get(
  "/users/:id",
  getSingleUser
);

router.put(
  "/users/:id",
  updateUser
);

router.delete(
  "/users/:id",
  deleteUser
);

router.post(
  "/create-admin",
  createAdmin
);

router.get(
  "/emergencies",
  getAllEmergencies
);

router.get(
  "/emergencies/:id",
  getAdminEmergency
);

router.put(
  "/emergencies/:id/reassign",
  reassignAmbulance
);

router.get(
  "/fleet",
  getAmbulanceFleet
);

router.post(
  "/fleet",
  createAmbulance
);

router.put(
  "/fleet/:id/location",
  updateAmbulanceLocation
);

router.get(
  "/hospitals",
  getHospitals
);

router.post(
  "/hospitals",
  createHospital
);

router.put(
  "/hospitals/:id",
  updateHospital
);

router.get(
  "/memberships",
  getMemberships
);

router.get(
  "/export/emergencies",
  exportEmergencies
);

module.exports = router;