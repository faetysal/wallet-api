
const pool = require("../../config/database");

async function createCustomer(data) {
  const query = `
    INSERT INTO customers (
      email,
      first_name,
      last_name
    )
    VALUES ($1, $2, $3)
    RETURNING
      id,
      email,
      first_name,
      last_name,
      status,
      created_at;
  `;

  const values = [
    data.email,
    data.firstName,
    data.lastName,
  ];

  const result = await pool.query(query, values);

  return result.rows[0];
}

module.exports = { createCustomer };
