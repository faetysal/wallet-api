const { z } = require("zod");

function requireCustomer(req, res, next) {
  const result = z.string().uuid().safeParse(
    req.get("X-Customer-Id")
  );

  if (!result.success) {
    return res.status(400).json({
      success: false,
      message: "A valid X-Customer-Id header is required",
    });
  }

  req.user = {
    customerId: result.data,
  };

  next();
}

module.exports = { requireCustomer };