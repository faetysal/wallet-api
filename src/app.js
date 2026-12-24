
const express = require("express");
const helmet = require("helmet");

const customerRoutes = require("./modules/customers/customer.routes");
const walletRoutes = require("./modules/wallets/wallet.routes");
const transferRoutes = require("./modules/transfers/transfer.routes");
const paymentxRoutes = require("./modules/webhooks/paymentx.routes");
const transactionRoutes = require("./modules/transactions/transaction.routes");
const { errorHandler } = require("./middlewares/error.middleware");

const app = express();

// Security-related HTTP headers
app.use(helmet());

// Webhooks need the unparsed request body for signature verification.
app.use("/webhooks/paymentx", paymentxRoutes);

// Parse JSON request bodies
app.use(express.json({ limit: "32kb" }));

// Health check
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "wallet-api",
  });
});

// API routes
app.use("/", transactionRoutes);
app.use("/customers", customerRoutes);
app.use("/wallets", walletRoutes);
app.use("/transfers", transferRoutes);

// Handle unknown endpoints
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Centralized error handling
app.use(errorHandler);

module.exports = app;
