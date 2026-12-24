
const customerService = require("./customer.service");

async function createCustomer(req, res, next) {
  try {
    const customer = await customerService.createCustomer(req.body);

    return res.status(201).json({
      success: true,
      message: "Customer created successfully",
      data: customer,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { createCustomer };
