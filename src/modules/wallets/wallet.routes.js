
const express = require("express");

const walletController = require("./wallet.controller");

const {
  createWalletSchema,
  walletIdSchema,
} = require("./wallet.validation");

const { validate } = require("../../middlewares/validate.middleware");

const router = express.Router();

router.post(
  "/",
  validate(createWalletSchema),
  walletController.createWallet
);

router.get(
  "/:id/balance",
  validate(walletIdSchema, "params"),
  walletController.getWalletBalance
);

router.get(
  "/:id",
  validate(walletIdSchema, "params"),
  walletController.getWallet
);

module.exports = router;
