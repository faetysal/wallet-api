
const pool = require("../../config/database");

function createHttpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getExternalClearingAccount(client) {
  /*
   * Serialize creation of the singleton NGN clearing account.
   * The lock is held until this database transaction ends.
   */
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext($1))`,
    ["paymentx-ngn-external-clearing"]
  );

  const existing = await client.query(
    `
      SELECT id
      FROM ledger_accounts
      WHERE account_type = 'external_clearing'
        AND currency = 'NGN'
      LIMIT 1
    `
  );

  if (existing.rowCount > 0) {
    return existing.rows[0].id;
  }

  const created = await client.query(
    `
      INSERT INTO ledger_accounts (account_type, currency)
      VALUES ('external_clearing', 'NGN')
      RETURNING id
    `
  );

  return created.rows[0].id;
}

async function processWebhook(payload) {
  if (
    !payload ||
    typeof payload.event_id !== "string" ||
    typeof payload.event_type !== "string" ||
    !payload.data
  ) {
    throw createHttpError("Invalid webhook payload", 400);
  }

  const {
    reference,
    amount,
    currency,
    status,
  } = payload.data;

  if (
    typeof reference !== "string" ||
    typeof amount !== "string" ||
    !/^[1-9]\d*$/.test(amount) ||
    currency !== "NGN"
  ) {
    throw createHttpError("Invalid payment data", 400);
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    /*
     * Register this provider event.
     * A duplicate event ID cannot be inserted twice.
     */
    const eventResult = await client.query(
      `
        INSERT INTO payment_events (
          provider,
          provider_event_id,
          event_type,
          payload,
          processing_status
        )
        VALUES ('paymentx', $1, $2, $3::jsonb, 'pending')
        ON CONFLICT (provider, provider_event_id)
        DO NOTHING
        RETURNING id
      `,
      [
        payload.event_id,
        payload.event_type,
        JSON.stringify(payload),
      ]
    );

    if (eventResult.rowCount === 0) {
      await client.query("COMMIT");

      return {
        message: "Webhook already received",
        duplicate: true,
      };
    }

    const paymentEventId = eventResult.rows[0].id;

    /*
     * Non-success events are recorded but do not credit a wallet.
     * A separate reconciliation flow can handle failed payments.
     */
    if (
      payload.event_type !== "payment.successful" ||
      status !== "successful"
    ) {
      await client.query(
        `
          UPDATE payment_events
          SET processing_status = 'processed',
              processed_at = NOW()
          WHERE id = $1
        `,
        [paymentEventId]
      );

      await client.query("COMMIT");

      return {
        message: "Payment event recorded; no wallet credit made",
        duplicate: false,
      };
    }

    /*
     * Only a pending deposit created by our backend can be credited.
     * Lock it so another webhook cannot process it simultaneously.
     */
    const transactionResult = await client.query(
      `
        SELECT
          id,
          amount,
          currency,
          destination_wallet_id,
          status
        FROM transactions
        WHERE reference = $1
          AND transaction_type = 'deposit'
        FOR UPDATE
      `,
      [reference]
    );

    if (transactionResult.rowCount === 0) {
      await client.query(
        `
          UPDATE payment_events
          SET processing_status = 'failed',
              failure_reason = 'No matching deposit transaction'
          WHERE id = $1
        `,
        [paymentEventId]
      );

      await client.query("COMMIT");

      return {
        message: "Payment recorded for reconciliation",
        duplicate: false,
        reconciled: false,
      };
    }

    const transaction = transactionResult.rows[0];

    if (transaction.status !== "pending") {
      await client.query(
        `
          UPDATE payment_events
          SET processing_status = 'failed',
              failure_reason = 'Deposit is not pending'
          WHERE id = $1
        `,
        [paymentEventId]
      );

      await client.query("COMMIT");

      return {
        message: "Deposit is not eligible for credit",
        duplicate: false,
        reconciled: false,
      };
    }

    if (
      transaction.amount !== amount ||
      transaction.currency !== currency
    ) {
      await client.query(
        `
          UPDATE payment_events
          SET processing_status = 'failed',
              failure_reason = 'Payment amount or currency mismatch'
          WHERE id = $1
        `,
        [paymentEventId]
      );

      await client.query("COMMIT");

      return {
        message: "Payment requires reconciliation",
        duplicate: false,
        reconciled: false,
      };
    }

    /*
     * Lock the destination wallet and its customer.
     * This prevents concurrent spending or account suspension
     * from racing with the deposit.
     */
    const walletResult = await client.query(
      `
        SELECT
          w.id,
          w.ledger_account_id,
          w.balance,
          w.status,
          c.status AS customer_status
        FROM wallets w
        JOIN customers c ON c.id = w.customer_id
        WHERE w.id = $1
        FOR UPDATE OF w, c
      `,
      [transaction.destination_wallet_id]
    );

    if (
      walletResult.rowCount === 0 ||
      walletResult.rows[0].status !== "active" ||
      walletResult.rows[0].customer_status !== "active"
    ) {
      await client.query(
        `
          UPDATE payment_events
          SET processing_status = 'failed',
              failure_reason = 'Destination wallet or customer is inactive'
          WHERE id = $1
        `,
        [paymentEventId]
      );

      await client.query("COMMIT");

      return {
        message: "Payment requires reconciliation",
        duplicate: false,
        reconciled: false,
      };
    }

    const wallet = walletResult.rows[0];

    const clearingAccountId =
      await getExternalClearingAccount(client);

    // Credit the wallet.
    await client.query(
      `
        UPDATE wallets
        SET balance = balance + $1::bigint,
            updated_at = NOW()
        WHERE id = $2
      `,
      [amount, wallet.id]
    );

    // Mark the deposit successful.
    await client.query(
      `
        UPDATE transactions
        SET status = 'successful',
            updated_at = NOW()
        WHERE id = $1
      `,
      [transaction.id]
    );

    /*
     * Double-entry accounting:
     * debit external clearing, credit customer wallet.
     */
    await client.query(
      `
        INSERT INTO ledger_entries (
          transaction_id,
          ledger_account_id,
          entry_type,
          amount
        )
        VALUES
          ($1, $2, 'debit', $3),
          ($1, $4, 'credit', $3)
      `,
      [
        transaction.id,
        clearingAccountId,
        amount,
        wallet.ledger_account_id,
      ]
    );

    // Mark the provider event as processed.
    await client.query(
      `
        UPDATE payment_events
        SET processing_status = 'processed',
            transaction_id = $1,
            processed_at = NOW()
        WHERE id = $2
      `,
      [transaction.id, paymentEventId]
    );

    // Save an event for downstream consumers.
    await client.query(
      `
        INSERT INTO outbox_events (
          transaction_id,
          event_type,
          payload
        )
        VALUES ($1, 'deposit.completed', $2::jsonb)
      `,
      [
        transaction.id,
        JSON.stringify({
          transactionId: transaction.id,
          reference,
          amount,
          currency,
        }),
      ]
    );

    await client.query("COMMIT");

    return {
      message: "Deposit processed successfully",
      duplicate: false,
      reconciled: true,
    };

  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Webhook rollback failed:", rollbackError);
    }

    throw error;

  } finally {
    client.release();
  }
}

module.exports = { processWebhook };
