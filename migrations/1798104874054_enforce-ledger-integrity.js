exports.up = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION assert_transaction_ledger_balanced()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      target_transaction_id UUID;
      transaction_status VARCHAR(20);
      entry_count BIGINT;
      debit_total NUMERIC;
      credit_total NUMERIC;
    BEGIN
      IF TG_TABLE_NAME = 'transactions' THEN
        target_transaction_id := NEW.id;
      ELSIF TG_OP = 'DELETE' THEN
        target_transaction_id := OLD.transaction_id;
      ELSE
        target_transaction_id := NEW.transaction_id;
      END IF;

      SELECT status
      INTO transaction_status
      FROM transactions
      WHERE id = target_transaction_id;

      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      -- Pending and failed transactions are not posted transactions.
      IF transaction_status <> 'successful' THEN
        RETURN NULL;
      END IF;

      SELECT
        COUNT(*),
        COALESCE(
          SUM(amount) FILTER (WHERE entry_type = 'debit'),
          0
        ),
        COALESCE(
          SUM(amount) FILTER (WHERE entry_type = 'credit'),
          0
        )
      INTO
        entry_count,
        debit_total,
        credit_total
      FROM ledger_entries
      WHERE transaction_id = target_transaction_id;

      IF entry_count < 2 OR debit_total <> credit_total THEN
        RAISE EXCEPTION
          'Successful transaction % has an unbalanced ledger',
          target_transaction_id
          USING ERRCODE = '23514';
      END IF;

      RETURN NULL;
    END;
    $$;
  `);

  pgm.sql(`
    CREATE CONSTRAINT TRIGGER transactions_ledger_balance_check
    AFTER INSERT OR UPDATE ON transactions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_transaction_ledger_balanced();
  `);

  pgm.sql(`
    CREATE CONSTRAINT TRIGGER ledger_entries_balance_check
    AFTER INSERT OR UPDATE OR DELETE ON ledger_entries
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_transaction_ledger_balanced();
  `);

  pgm.sql(`
    CREATE OR REPLACE FUNCTION prevent_ledger_entry_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION
        'Ledger entries are immutable. Use a reversal transaction instead.'
        USING ERRCODE = '55000';
    END;
    $$;
  `);

  pgm.sql(`
    CREATE TRIGGER ledger_entries_immutable
    BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW
    EXECUTE FUNCTION prevent_ledger_entry_mutation();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS ledger_entries_immutable
    ON ledger_entries;
  `);

  pgm.sql(`
    DROP TRIGGER IF EXISTS ledger_entries_balance_check
    ON ledger_entries;
  `);

  pgm.sql(`
    DROP TRIGGER IF EXISTS transactions_ledger_balance_check
    ON transactions;
  `);

  pgm.sql(`
    DROP FUNCTION IF EXISTS prevent_ledger_entry_mutation();
  `);

  pgm.sql(`
    DROP FUNCTION IF EXISTS assert_transaction_ledger_balanced();
  `);
};