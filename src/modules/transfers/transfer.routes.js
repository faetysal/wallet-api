const express = require("express");

const transferController = require("./transfer.controller");
const { createTransferSchema } = require("./transfer.validation");
const { validate } = require("../../middlewares/validate.middleware");

const router = express.Router();

router.post(
  "/",
  validate(createTransferSchema),
  transferController.createTransfer
);

module.exports = router;