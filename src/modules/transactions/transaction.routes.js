const express = require("express");

const controller = require("./transaction.controller");
const { requireCustomer } = require("../../middlewares/require-customer.middleware");
const { validate } = require("../../middlewares/validate.middleware");

const {
  transactionIdSchema,
  walletHistorySchema,
  historyQuerySchema,
} = require("./transaction.validation");

const router = express.Router();

router.get(
  "/transfers/:id",
  requireCustomer,
  validate(transactionIdSchema, "params"),
  controller.getTransactionById
);

router.get(
  "/wallets/:id/transactions",
  requireCustomer,
  validate(walletHistorySchema, "params"),
  // validate(historyQuerySchema, "query"),
  controller.getWalletTransactions
);

module.exports = router;