
const { z } = require("zod");

const createWalletSchema = z.object({
  customerId: z.string().uuid(
    "A valid customer ID is required"
  ),
}).strict();

const walletIdSchema = z.object({
  id: z.string().uuid(
    "A valid wallet ID is required"
  ),
});

module.exports = {
  createWalletSchema,
  walletIdSchema,
};
