const paymentxService = require("./paymentx.service");

async function handlePaymentXWebhook(req, res, next) {
  try {
    const result = await paymentxService.processWebhook(
      req.webhookPayload
    );

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { handlePaymentXWebhook };