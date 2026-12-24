
const express = require("express");

const customerController = require("./customer.controller");
const { createCustomerSchema } = require("./customer.validation");
const { validate } = require("../../middlewares/validate.middleware");

const router = express.Router();

router.post(
  "/",
  validate(createCustomerSchema),
  customerController.createCustomer
);

module.exports = router;
