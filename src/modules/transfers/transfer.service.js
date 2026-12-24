
const crypto = require("crypto");
const pool = require("../../config/database");

function createHttpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function hashRequest(data) {
  // Property order is deliberately fixed for a stable hash.
  const normalized = JSON.stringify({
    sourceWalletId: data.sourceWalletId,
    destinationWalletId: data.destinationWalletId,
    amount: data.amount,
    description: data.description || null,
  });

  return crypto
    .createHash("sha256")
    .update(normalized)
    .digest("hex");
}

async function createTransfer(data, idempotencyKey) {
  if (
    !idempotencyKey ||
    idempotencyKey.length > 150
  ) {
    throw createHttpError(
      "A valid Idempotency-Key header is required",
      400
    );
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    /*
     * Look up the source wallet's owner.
     * Wallet ownership is immutable in this design.
     */
    const ownerResult = await client.query(
      `SELECT customer_id
       FROM wallets
       WHERE id = $1`,
      [data.sourceWalletId]
    );

    if (ownerResult.rowCount === 0) {
      throw createHttpError("Source wallet not found", 404);
    }

    const customerId = ownerResult.rows[0].customer_id;
    const requestHash = hashRequest(data);

    /*
     * Reserve the idempotency key.
     * A concurrent request using the same key will wait
     * for the first transaction to commit or roll back.
     */
    await client.query(
      `
        INSERT INTO idempotency_keys (
          customer_id,
          idempotency_key,
          request_hash
        )
        VALUES ($1, $2, $3)
        ON CONFLICT (customer_id, idempotency_key)
        DO NOTHING
      `,
      [customerId, idempotencyKey, requestHash]
    );

    const keyResult = await client.query(
      `
        SELECT *
        FROM idempotency_keys
        WHERE customer_id = $1
          AND idempotency_key = $2
        FOR UPDATE
      `,
      [customerId, idempotencyKey]
    );

    const keyRecord = keyResult.rows[0];

    if (keyRecord.request_hash !== requestHash) {
      throw createHttpError(
        "Idempotency key was already used with a different request",
        409
      );
    }

    // Return the original result for a repeated request.
    if (keyRecord.response_body !== null) {
      await client.query("COMMIT");

      return {
        statusCode: keyRecord.response_status,
        body: keyRecord.response_body,
        replayed: true,
      };
    }

    /*
     * Lock both wallets in a consistent order.
     * This reduces deadlock risk when two transfers involve
     * the same wallets in opposite directions.
     */
    const walletResult = await client.query(
      `
        SELECT
          w.id,
          w.customer_id,
          w.ledger_account_id,
          w.balance,
          w.currency,
          w.status,
          c.status AS customer_status
        FROM wallets w
        JOIN customers c ON c.id = w.customer_id
        WHERE w.id = ANY($1::uuid[])
        ORDER BY w.id
        FOR UPDATE OF w
      `,
      [[data.sourceWalletId, data.destinationWalletId]]
    );

    if (walletResult.rowCount !== 2) {
      throw createHttpError(
        "One or both wallets were not found",
        404
      );
    }

    const wallets = new Map(
      walletResult.rows.map((wallet) => [wallet.id, wallet])
    );

    const source = wallets.get(data.sourceWalletId);
    const destination = wallets.get(data.destinationWalletId);

    if (source.status !== "active" ||
        destination.status !== "active") {
      throw createHttpError(
        "Both wallets must be active",
        409
      );
    }

    if (source.customer_status !== "active" ||
        destination.customer_status !== "active") {
      throw createHttpError(
        "Both customers must be active",
        409
      );
    }

    if (source.currency !== destination.currency) {
      throw createHttpError(
        "Wallet currencies must match",
        400
      );
    }

    if (source.currency !== "NGN") {
      throw createHttpError(
        "Only NGN transfers are supported",
        400
      );
    }

    const amount = BigInt(data.amount);
    const sourceBalance = BigInt(source.balance);

    if (sourceBalance < amount) {
      throw createHttpError(
        "Insufficient wallet balance",
        409
      );
    }

    /*
     * Debit the sender. The balance condition is a second
     * safeguard against a negative balance.
     */
    const debitResult = await client.query(
      `
        UPDATE wallets
        SET balance = balance - $1::bigint,
            updated_at = NOW()
        WHERE id = $2
          AND balance >= $1::bigint
        RETURNING balance
      `,
      [data.amount, source.id]
    );

    if (debitResult.rowCount !== 1) {
      throw createHttpError(
        "Insufficient wallet balance",
        409
      );
    }

    // Credit the recipient.
    await client.query(
      `
        UPDATE wallets
        SET balance = balance + $1::bigint,
            updated_at = NOW()
        WHERE id = $2
      `,
      [data.amount, destination.id]
    );

    // Create the financial transaction.
    const transactionResult = await client.query(
      `
        INSERT INTO transactions (
          reference,
          transaction_type,
          status,
          amount,
          currency,
          source_wallet_id,
          destination_wallet_id,
          description
        )
        VALUES ($1, 'transfer', 'successful', $2, 'NGN', $3, $4, $5)
        RETURNING
          id,
          reference,
          transaction_type,
          status,
          amount,
          currency,
          source_wallet_id,
          destination_wallet_id,
          description,
          created_at
      `,
      [
        `TRF-${crypto.randomUUID()}`,
        data.amount,
        source.id,
        destination.id,
        data.description || null,
      ]
    );

    const transaction = transactionResult.rows[0];

    /*
     * Double-entry ledger:
     * one debit and one equal credit.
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
        source.ledger_account_id,
        data.amount,
        destination.ledger_account_id,
      ]
    );

    // Record an event for asynchronous downstream processing.
    await client.query(
      `
        INSERT INTO outbox_events (
          transaction_id,
          event_type,
          payload
        )
        VALUES ($1, $2, $3::jsonb)
      `,
      [
        transaction.id,
        "transfer.completed",
        JSON.stringify({
          transactionId: transaction.id,
          reference: transaction.reference,
          amount: data.amount,
          currency: "NGN",
        }),
      ]
    );

    const responseBody = {
      success: true,
      message: "Transfer completed successfully",
      data: transaction,
    };

    // Save the original response for idempotent retries.
    await client.query(
      `
        UPDATE idempotency_keys
        SET response_status = 201,
            response_body = $1::jsonb,
            transaction_id = $2
        WHERE customer_id = $3
          AND idempotency_key = $4
      `,
      [
        JSON.stringify(responseBody),
        transaction.id,
        customerId,
        idempotencyKey,
      ]
    );

    await client.query("COMMIT");

    return {
      statusCode: 201,
      body: responseBody,
      replayed: false,
    };

  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Rollback failed:", rollbackError);
    }

    throw error;

  } finally {
    client.release();
  }
}

module.exports = { createTransfer };
