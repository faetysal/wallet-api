const { z } = require("zod");

const transactionIdSchema = z.object({
  id: z.string().uuid("A valid transaction ID is required"),
});

const walletHistorySchema = z.object({
  id: z.string().uuid("A valid wallet ID is required"),
});

const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(1000).optional(),
});

module.exports = {
  transactionIdSchema,
  walletHistorySchema,
  historyQuerySchema,
};