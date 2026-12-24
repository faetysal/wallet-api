const transferService = require("./transfer.service");

async function createTransfer(req, res, next) {
  try {
    const idempotencyKey = req.get("Idempotency-Key");

    const result = await transferService.createTransfer(
      req.body,
      idempotencyKey
    );

    res.set(
      "Idempotent-Replayed",
      result.replayed ? "true" : "false"
    );

    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    next(error);
  }
}

module.exports = { createTransfer };