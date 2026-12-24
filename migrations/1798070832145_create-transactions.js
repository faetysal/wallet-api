
exports.up = (pgm) => {
  pgm.createTable("transactions", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    reference: {
      type: "varchar(100)",
      notNull: true,
      unique: true,
    },

    transaction_type: {
      type: "varchar(30)",
      notNull: true,
    },

    status: {
      type: "varchar(20)",
      notNull: true,
      default: "pending",
    },

    amount: {
      type: "bigint",
      notNull: true,
    },

    currency: {
      type: "char(3)",
      notNull: true,
      default: "NGN",
    },

    source_wallet_id: {
      type: "uuid",
      references: "wallets(id)",
      onDelete: "RESTRICT",
    },

    destination_wallet_id: {
      type: "uuid",
      references: "wallets(id)",
      onDelete: "RESTRICT",
    },

    description: {
      type: "text",
    },

    metadata: {
      type: "jsonb",
      notNull: true,
      default: pgm.func("'{}'::jsonb"),
    },

    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },

    updated_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },
  });

  pgm.addConstraint(
    "transactions",
    "transactions_amount_positive",
    { check: "amount > 0" }
  );

  pgm.addConstraint(
    "transactions",
    "transactions_currency_check",
    { check: "currency = 'NGN'" }
  );

  pgm.addConstraint(
    "transactions",
    "transactions_type_check",
    {
      check: `
        transaction_type IN (
          'deposit',
          'transfer',
          'withdrawal',
          'reversal'
        )
      `,
    }
  );

  pgm.addConstraint(
    "transactions",
    "transactions_status_check",
    {
      check: `
        status IN (
          'pending',
          'processing',
          'successful',
          'failed',
          'reversed'
        )
      `,
    }
  );

  pgm.addConstraint(
    "transactions",
    "transactions_different_wallets",
    {
      check: `
        source_wallet_id IS NULL
        OR destination_wallet_id IS NULL
        OR source_wallet_id <> destination_wallet_id
      `,
    }
  );

  pgm.createIndex(
    "transactions",
    ["source_wallet_id", "created_at"],
    { name: "idx_transactions_source_created" }
  );

  pgm.createIndex(
    "transactions",
    ["destination_wallet_id", "created_at"],
    { name: "idx_transactions_destination_created" }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("transactions");
};
