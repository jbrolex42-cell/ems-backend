
const express = require("express");

const {
  createDonation,
  mpesaCallback,
  kcbCallback,
  airtelCallback,
  getDonationStatus,
  queryDonationPayment,
  createBankDonation,
} = require("../controllers/donationController");

const router = express.Router();

// Test donation routes
router.get("/test", (req, res) => {
  res.json({
    success: true,
    message: "Donation routes are working",
  });
});

// M-Pesa STK Push
router.post("/mpesa/stkpush", createDonation);

// Keep the existing M-Pesa endpoint for compatibility
router.post("/mpesa", createDonation);

// M-Pesa callback
router.post("/mpesa/callback", mpesaCallback);

// KCB
router.post("/kcb", createDonation);
router.post("/kcb/callback", kcbCallback);

// Airtel Money
router.post("/airtel", createDonation);
router.post("/airtel/callback", airtelCallback);

// Bank donations
router.post("/bank", createBankDonation);

// Donation status
router.get("/status/:id", getDonationStatus);
router.get("/:id/query", queryDonationPayment);

module.exports = router;