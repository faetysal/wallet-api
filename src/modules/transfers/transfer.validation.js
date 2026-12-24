const { z } = require("zod");

const MAX_BIGINT = 9223372036854775807n;

const createTransferSchema = z.object({
  sourceWalletId: z.string().uuid(),
  destinationWalletId: z.string().uuid(),

  // Keep money as a string; never use floating-point numbers.
  amount: z
    .string()
    .regex(/^[1-9]\d*$/, "Amount must be a positive integer in kobo")
    .max(19)
    .refine(
      (value) => BigInt(value) <= MAX_BIGINT,
      "Amount exceeds the supported limit"
    ),

  description: z.string().trim().max(500).optional(),
}).strict().refine(
  (data) => data.sourceWalletId !== data.destinationWalletId,
  {
    message: "Source and destination wallets must be different",
    path: ["destinationWalletId"],
  }
);

module.exports = { createTransferSchema };