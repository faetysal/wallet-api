const pool = require("../../config/database");
const transactionService = require("./transaction.service");
const {
  historyQuerySchema,
} = require("./transaction.validation");

async function getWalletTransactions(req, res, next) {
  try {
    const queryResult = historyQuerySchema.safeParse(req.query);

    if (!queryResult.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination parameters",
        errors: queryResult.error.issues,
      });
    }

    const { limit, cursor } = queryResult.data;

    const result = await transactionService.getWalletTransactions(
      pool,
      {
        walletId: req.params.id,
        customerId: req.user.customerId,
        limit: limit,
        cursor: cursor,
      }
    );

    return res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
      },
    });
  } catch (error) {
    next(error);
  }
}

async function getTransactionById(req, res, next) {
  try {
    const transaction = await transactionService.getTransactionById(
      pool,
      {
        transactionId: req.params.id,
        customerId: req.user.customerId,
      }
    );

    if (!transaction) {
      // Same response for missing and unauthorized resources.
      return res.status(404).json({
        success: false,
        message: "Transaction not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: transaction,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getWalletTransactions,
  getTransactionById,
};