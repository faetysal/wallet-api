
exports.up = (pgm) => {
  pgm.createTable("wallets", {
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

    ledger_account_id: {
      type: "uuid",
      notNull: true,
      unique: true,
    },

    currency: {
      type: "char(3)",
      notNull: true,
      default: "NGN",
    },

    balance: {
      type: "bigint",
      notNull: true,
      default: 0,
    },

    status: {
      type: "varchar(20)",
      notNull: true,
      default: "active",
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
    "wallets",
    "wallets_balance_non_negative",
    {
      check: "balance >= 0",
    }
  );

  pgm.addConstraint(
    "wallets",
    "wallets_currency_check",
    {
      check: "currency = 'NGN'",
    }
  );

  pgm.addConstraint(
    "wallets",
    "wallets_status_check",
    {
      check: "status IN ('active', 'frozen', 'closed')",
    }
  );

  pgm.addConstraint(
    "wallets",
    "wallets_ledger_account_currency_fk",
    {
      foreignKeys: {
        columns: ["ledger_account_id", "currency"],
        references: "ledger_accounts(id, currency)",
        onDelete: "RESTRICT",
      },
    }
  );

  pgm.createIndex("wallets", "customer_id", {
    name: "idx_wallets_customer_id",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("wallets");
};
