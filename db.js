const Database = require('better-sqlite3');
const db = new Database('alfaiz_marketplace.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT,
    email TEXT UNIQUE,
    phone TEXT,
    password_hash TEXT
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_code TEXT,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    items_json TEXT,
    total_amount REAL
  );

  CREATE TABLE IF NOT EXISTS custom_sourcing (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tracking_code TEXT,
    product_name TEXT,
    quantity INTEGER,
    target_budget TEXT,
    specs TEXT,
    destination TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    delivery_tier TEXT,
    media_files_json TEXT
  );

  CREATE TABLE IF NOT EXISTS support_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_code TEXT,
    channel TEXT,
    department TEXT,
    sender_name TEXT,
    sender_contact TEXT,
    subject TEXT,
    message TEXT
  );
`);

module.exports = db;