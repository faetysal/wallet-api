const express = require("express");

const { verifyPaymentXSignature } = require("./paymentx.middleware");
const { handlePaymentXWebhook } = require("./paymentx.controller");

const router = express.Router();

router.post(
  "/",
  express.raw({
    type: "application/json",
    limit: "64kb",
  }),
  verifyPaymentXSignature,
  handlePaymentXWebhook
);

module.exports = router;