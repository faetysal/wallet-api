
exports.up = (pgm) => {
  pgm.createTable("idempotency_keys", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    customer_id: {
      type: "uuid",
      notNull: true,
      references: "customers(id)",
      onDelete: "RESTRICT",
    },

    idempotency_key: {
      type: "varchar(150)",
      notNull: true,
    },

    request_hash: {
      type: "varchar(64)",
      notNull: true,
    },

    response_status: {
      type: "integer",
    },

    response_body: {
      type: "jsonb",
    },

    transaction_id: {
      type: "uuid",
      references: "transactions(id)",
      onDelete: "RESTRICT",
    },

    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },

    expires_at: {
      type: "timestamptz",
    },
  });

  pgm.addConstraint(
    "idempotency_keys",
    "idempotency_customer_key_unique",
    {
      unique: ["customer_id", "idempotency_key"],
    }
  );

  pgm.addConstraint(
    "idempotency_keys",
    "idempotency_response_status_check",
    {
      check: `
        response_status IS NULL
        OR response_status BETWEEN 100 AND 599
      `,
    }
  );

  pgm.createIndex(
    "idempotency_keys",
    ["expires_at"],
    {
      name: "idx_idempotency_keys_expires_at",
      where: "expires_at IS NOT NULL",
    }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("idempotency_keys");
};
