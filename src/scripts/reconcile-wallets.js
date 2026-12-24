
require("dotenv").config();

const pool = require("../config/database");

async function reconcileWallets() {
  try {
    const walletResult = await pool.query(`
      SELECT
        w.id AS wallet_id,
        w.customer_id,
        w.balance::numeric AS stored_balance,
        COALESCE(
          SUM(
            CASE
              WHEN le.entry_type = 'credit' THEN le.amount
              WHEN le.entry_type = 'debit' THEN -le.amount
              ELSE 0
            END
          ),
          0
        ) AS ledger_balance
      FROM wallets w
      JOIN ledger_accounts la
        ON la.id = w.ledger_account_id
      LEFT JOIN ledger_entries le
        ON le.ledger_account_id = la.id
      GROUP BY w.id, w.customer_id, w.balance
      HAVING
        w.balance::numeric <> COALESCE(
          SUM(
            CASE
              WHEN le.entry_type = 'credit' THEN le.amount
              WHEN le.entry_type = 'debit' THEN -le.amount
              ELSE 0
            END
          ),
          0
        )
      ORDER BY w.id
    `);

    const transactionResult = await pool.query(`
      SELECT
        t.id,
        t.reference,
        t.transaction_type,
        COUNT(le.id) AS entry_count,
        COALESCE(
          SUM(le.amount) FILTER (
            WHERE le.entry_type = 'debit'
          ),
          0
        ) AS debit_total,
        COALESCE(
          SUM(le.amount) FILTER (
            WHERE le.entry_type = 'credit'
          ),
          0
        ) AS credit_total
      FROM transactions t
      LEFT JOIN ledger_entries le
        ON le.transaction_id = t.id
      WHERE t.status = 'successful'
      GROUP BY t.id
      HAVING
        COUNT(le.id) < 2
        OR COALESCE(
          SUM(le.amount) FILTER (
            WHERE le.entry_type = 'debit'
          ),
          0
        ) <> COALESCE(
          SUM(le.amount) FILTER (
            WHERE le.entry_type = 'credit'
          ),
          0
        )
      ORDER BY t.created_at DESC
    `);

    console.log("\nWALLET BALANCE DISCREPANCIES");
    console.table(walletResult.rows);

    console.log("\nUNBALANCED SUCCESSFUL TRANSACTIONS");
    console.table(transactionResult.rows);

    const healthy =
      walletResult.rowCount === 0 &&
      transactionResult.rowCount === 0;

    console.log(
      healthy
        ? "\nReconciliation passed."
        : "\nReconciliation found discrepancies. Investigate before taking corrective action."
    );

    if (!healthy) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error("Reconciliation failed:", error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

reconcileWallets();
