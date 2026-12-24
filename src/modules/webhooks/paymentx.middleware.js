
const crypto = require("crypto");

function verifyPaymentXSignature(req, res, next) {
  const signature = req.get("x-paymentx-signature");
  const secret = process.env.PAYMENTX_WEBHOOK_SECRET;

  if (!secret || !signature || !Buffer.isBuffer(req.body)) {
    return res.status(401).json({
      success: false,
      message: "Invalid webhook signature",
    });
  }

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(req.body)
    .digest("hex");

  const received = Buffer.from(signature, "hex");
  const expected = Buffer.from(expectedSignature, "hex");

  if (
    received.length !== expected.length ||
    !crypto.timingSafeEqual(received, expected)
  ) {
    return res.status(401).json({
      success: false,
      message: "Invalid webhook signature",
    });
  }

  try {
    req.webhookPayload = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON payload",
    });
  }

  next();
}

module.exports = { verifyPaymentXSignature };
