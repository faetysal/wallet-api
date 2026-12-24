
const pool = require("../../config/database");

async function createWallet(customerId) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Confirm that the customer exists and is active.
    const customerResult = await client.query(
      `
        SELECT id, status
        FROM customers
        WHERE id = $1
        FOR SHARE
      `,
      [customerId]
    );

    if (customerResult.rowCount === 0) {
      const error = new Error("Customer not found");
      error.statusCode = 404;
      throw error;
    }

    if (customerResult.rows[0].status !== "active") {
      const error = new Error("Customer is not active");
      error.statusCode = 409;
      throw error;
    }

    // 1. Create the customer's ledger account.
    const ledgerResult = await client.query(
      `
        INSERT INTO ledger_accounts (
          account_type,
          currency
        )
        VALUES ('customer_wallet', 'NGN')
        RETURNING id
      `
    );

    const ledgerAccountId = ledgerResult.rows[0].id;

    // 2. Create the wallet linked to that ledger account.
    const walletResult = await client.query(
      `
        INSERT INTO wallets (
          customer_id,
          ledger_account_id,
          currency,
          balance
        )
        VALUES ($1, $2, 'NGN', 0)
        RETURNING
          id,
          customer_id,
          currency,
          balance,
          status,
          created_at
      `,
      [customerId, ledgerAccountId]
    );

    await client.query("COMMIT");

    return walletResult.rows[0];

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;

  } finally {
    client.release();
  }
}

async function getWallet(walletId) {
  const result = await pool.query(
    `
      SELECT
        id,
        customer_id,
        currency,
        balance,
        status,
        created_at
      FROM wallets
      WHERE id = $1
    `,
    [walletId]
  );

  return result.rows[0] || null;
}

async function getWalletBalance(walletId) {
  const result = await pool.query(
    `
      SELECT
        id,
        balance,
        currency
      FROM wallets
      WHERE id = $1
    `,
    [walletId]
  );

  return result.rows[0] || null;
}

module.exports = {
  createWallet,
  getWallet,
  getWalletBalance,
};
