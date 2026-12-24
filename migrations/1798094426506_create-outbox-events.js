
exports.up = (pgm) => {
  pgm.createTable("outbox_events", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    transaction_id: {
      type: "uuid",
      references: "transactions(id)",
      onDelete: "RESTRICT",
    },

    event_type: {
      type: "varchar(100)",
      notNull: true,
    },

    payload: {
      type: "jsonb",
      notNull: true,
    },

    status: {
      type: "varchar(20)",
      notNull: true,
      default: "pending",
    },

    attempts: {
      type: "integer",
      notNull: true,
      default: 0,
    },

    available_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },

    locked_at: {
      type: "timestamptz",
    },

    locked_by: {
      type: "varchar(100)",
    },

    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },

    processed_at: {
      type: "timestamptz",
    },

    last_error: {
      type: "text",
    },
  });

  pgm.addConstraint(
    "outbox_events",
    "outbox_events_status_check",
    {
      check: `
        status IN (
          'pending',
          'processing',
          'processed',
          'failed'
        )
      `,
    }
  );

  pgm.addConstraint(
    "outbox_events",
    "outbox_events_attempts_check",
    {
      check: "attempts >= 0",
    }
  );

  pgm.createIndex(
    "outbox_events",
    ["available_at", "created_at"],
    {
      name: "idx_outbox_pending_events",
      where: "status = 'pending'",
    }
  );

  pgm.createIndex(
    "outbox_events",
    ["locked_at"],
    {
      name: "idx_outbox_processing_events",
      where: "status = 'processing'",
    }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("outbox_events");
};
