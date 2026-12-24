
exports.up = (pgm) => {
  pgm.createTable("payment_events", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    provider: {
      type: "varchar(50)",
      notNull: true,
    },

    provider_event_id: {
      type: "varchar(150)",
      notNull: true,
    },

    event_type: {
      type: "varchar(100)",
      notNull: true,
    },

    transaction_id: {
      type: "uuid",
      references: "transactions(id)",
      onDelete: "RESTRICT",
    },

    payload: {
      type: "jsonb",
      notNull: true,
    },

    processing_status: {
      type: "varchar(20)",
      notNull: true,
      default: "pending",
    },

    received_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },

    processed_at: {
      type: "timestamptz",
    },

    failure_reason: {
      type: "text",
    },
  });

  pgm.addConstraint(
    "payment_events",
    "payment_events_provider_event_unique",
    {
      unique: ["provider", "provider_event_id"],
    }
  );

  pgm.addConstraint(
    "payment_events",
    "payment_events_status_check",
    {
      check: `
        processing_status IN (
          'pending',
          'processing',
          'processed',
          'failed'
        )
      `,
    }
  );

  pgm.createIndex(
    "payment_events",
    ["received_at"],
    { name: "idx_payment_events_received_at" }
  );

  pgm.createIndex(
    "payment_events",
    ["received_at"],
    {
      name: "idx_payment_events_pending",
      where: "processing_status = 'pending'",
    }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("payment_events");
};
