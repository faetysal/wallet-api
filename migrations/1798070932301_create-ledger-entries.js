
exports.up = (pgm) => {
  pgm.createTable("ledger_entries", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    transaction_id: {
      type: "uuid",
      notNull: true,
      references: "transactions(id)",
      onDelete: "RESTRICT",
    },

    ledger_account_id: {
      type: "uuid",
      notNull: true,
      references: "ledger_accounts(id)",
      onDelete: "RESTRICT",
    },

    entry_type: {
      type: "varchar(10)",
      notNull: true,
    },

    amount: {
      type: "bigint",
      notNull: true,
    },

    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },
  });

  pgm.addConstraint(
    "ledger_entries",
    "ledger_entries_type_check",
    {
      check: "entry_type IN ('debit', 'credit')",
    }
  );

  pgm.addConstraint(
    "ledger_entries",
    "ledger_entries_amount_positive",
    {
      check: "amount > 0",
    }
  );

  pgm.createIndex(
    "ledger_entries",
    ["transaction_id"],
    { name: "idx_ledger_entries_transaction" }
  );

  pgm.createIndex(
    "ledger_entries",
    ["ledger_account_id", "created_at"],
    { name: "idx_ledger_entries_account_created" }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("ledger_entries");
};
