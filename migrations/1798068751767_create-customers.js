
exports.up = (pgm) => {
  pgm.createTable("customers", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },

    email: {
      type: "varchar(255)",
      notNull: true,
    },

    first_name: {
      type: "varchar(100)",
      notNull: true,
    },

    last_name: {
      type: "varchar(100)",
      notNull: true,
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

  pgm.addConstraint("customers", "customers_status_check", {
    check: "status IN ('active', 'suspended', 'closed')",
  });

  pgm.createIndex(
    "customers",
    "lower(email)",
    {
      unique: true,
      name: "customers_email_lower_unique",
    }
  );
};

exports.down = (pgm) => {
  pgm.dropTable("customers");
};
