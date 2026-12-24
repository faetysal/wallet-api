exports.up = (pgm) => {
  pgm.addIndex("ledger_accounts", ["currency"], {
    name: "ledger_accounts_external_clearing_currency_unique",
    unique: true,
    where: "account_type = 'external_clearing'",
  });
};

exports.down = (pgm) => {
  pgm.dropIndex(
    "ledger_accounts",
    ["currency"],
    {
      name: "ledger_accounts_external_clearing_currency_unique",
    }
  );
};