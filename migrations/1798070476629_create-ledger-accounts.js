
exports.up = (pgm) => {
  pgm.createTable("ledger_accounts", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    account_type: {
      type: "varchar(30)",
      notNull: true,
    },

    currency: {
      type: "char(3)",
      notNull: true,
      default: "NGN",
    },

    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },
  });

  pgm.addConstraint(
    "ledger_accounts",
    "ledger_accounts_type_check",
    {
      check: `
        account_type IN (
          'customer_wallet',
          'external_clearing',
          'fee_revenue'
        )
      `,
    }
  );

  pgm.addConstraint(
    "ledger_accounts",
    "ledger_accounts_currency_check",
    {
      check: "currency = 'NGN'",
    }
  );

  pgm.addConstraint(
    "ledger_accounts",
    "ledger_accounts_id_currency_unique",
    {
      unique: ["id", "currency"],
    }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("ledger_accounts");
};
