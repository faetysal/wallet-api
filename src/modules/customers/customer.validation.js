
const { z } = require("zod");

const createCustomerSchema = z.object({
  email: z
    .string()
    .trim()
    .email("A valid email address is required")
    .max(255)
    .transform((value) => value.toLowerCase()),

  firstName: z
    .string()
    .trim()
    .min(2, "First name must contain at least 2 characters")
    .max(100),

  lastName: z
    .string()
    .trim()
    .min(2, "Last name must contain at least 2 characters")
    .max(100),
}).strict();

module.exports = { createCustomerSchema };
