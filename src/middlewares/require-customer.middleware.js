function requireCustomer(req, res, next) {
  const customerId = req.user?.customerId;

  if (!customerId) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  next();
}

module.exports = { requireCustomer };