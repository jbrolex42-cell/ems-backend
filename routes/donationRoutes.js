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

router.get("/test", (req, res) => {
  res.json({
    success: true,
    message: "Donation routes are working",
  });
});

router.post("/mpesa/stkpush", createDonation);

router.post("/mpesa", createDonation);

router.post("/mpesa/callback", mpesaCallback);

router.post("/kcb", createDonation);
router.post("/kcb/callback", kcbCallback);

router.post("/airtel", createDonation);
router.post("/airtel/callback", airtelCallback);

router.post("/bank", createBankDonation);

router.get("/status/:id", getDonationStatus);
router.get("/:id/query", queryDonationPayment);

module.exports = router;