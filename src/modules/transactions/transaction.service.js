
function createHttpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function encodeCursor(row) {
  const value = JSON.stringify({
    createdAt: row.created_at,
    id: row.id,
  });

  return Buffer.from(value).toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8")
    );

    if (
      typeof decoded.createdAt !== "string" ||
      typeof decoded.id !== "string" ||
      Number.isNaN(Date.parse(decoded.createdAt)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(decoded.id)
    ) {
      throw new Error("Invalid cursor");
    }

    return decoded;
  } catch {
    throw createHttpError("Invalid pagination cursor", 400);
  }
}

async function getWalletTransactions(
  pool,
  { walletId, customerId, limit, cursor }
) {
  const decodedCursor = decodeCursor(cursor);

  const values = [walletId, customerId];
  let cursorCondition = "";

  if (decodedCursor) {
    values.push(decodedCursor.createdAt, decodedCursor.id);

    cursorCondition = `
      AND (t.created_at, t.id) <
          ($3::timestamptz, $4::uuid)
    `;
  }

  const limitPosition = values.length + 1;
  values.push(limit + 1);

  const result = await pool.query(
    `
      SELECT
        t.id,
        t.reference,
        t.transaction_type,
        t.status,
        t.amount,
        t.currency,
        t.source_wallet_id,
        t.destination_wallet_id,
        t.description,
        t.created_at,
        CASE
          WHEN t.destination_wallet_id = $1 THEN 'credit'
          ELSE 'debit'
        END AS direction
      FROM transactions t
      WHERE (
        EXISTS (
          SELECT 1
          FROM wallets w
          WHERE w.id = $1
            AND w.customer_id = $2
        )
      )
      AND (
        t.source_wallet_id = $1
        OR t.destination_wallet_id = $1
      )
      ${cursorCondition}
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT $${limitPosition}
    `,
    values
  );

  const hasMore = result.rows.length > limit;
  const rows = hasMore
    ? result.rows.slice(0, limit)
    : result.rows;

  return {
    items: rows,
    nextCursor: hasMore
      ? encodeCursor(rows[rows.length - 1])
      : null,
    hasMore,
  };
}

async function getTransactionById(
  pool,
  { transactionId, customerId }
) {
  const result = await pool.query(
    `
      SELECT
        t.id,
        t.reference,
        t.transaction_type,
        t.status,
        t.amount,
        t.currency,
        t.source_wallet_id,
        t.destination_wallet_id,
        t.description,
        t.metadata,
        t.created_at,
        t.updated_at
      FROM transactions t
      WHERE t.id = $1
        AND (
          EXISTS (
            SELECT 1
            FROM wallets w
            WHERE w.id = t.source_wallet_id
              AND w.customer_id = $2
          )
          OR EXISTS (
            SELECT 1
            FROM wallets w
            WHERE w.id = t.destination_wallet_id
              AND w.customer_id = $2
          )
        )
    `,
    [transactionId, customerId]
  );

  return result.rows[0] || null;
}

module.exports = {
  getWalletTransactions,
  getTransactionById,
};
