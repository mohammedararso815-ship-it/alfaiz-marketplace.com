require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
require('dotenv').config({ path: require('path').resolve(__dirname, '.env'), override: true });

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const Stripe = require('stripe');
const Database = require('better-sqlite3');

const app = express();
const PORT = Number(process.env.PORT || 5000);
const JWT_SECRET = process.env.JWT_SECRET || 'alfaiz-dev-secret-change-in-prod';
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const serverEnvPath = path.resolve(__dirname, '.env');
const rootEnvPath = path.resolve(__dirname, '..', '.env');
let ADMIN_PASSKEY = process.env.ADMIN_PASSKEY || 'ALFAIZ-ADMIN-2026';

const stripe = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;

// Resolve SQLite database path (root alfaiz_marketplace.db or server/alfaiz_marketplace.db)
const rootDbPath = path.resolve(__dirname, '..', 'alfaiz_marketplace.db');
const serverDbPath = path.resolve(__dirname, 'alfaiz_marketplace.db');
const dbPath = fs.existsSync(rootDbPath) ? rootDbPath : serverDbPath;
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

// Ensure uploads directory exists
const uploadsDir = path.resolve(__dirname, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Initialize core tables if missing
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    phone TEXT NOT NULL DEFAULT 'N/A',
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    badge TEXT,
    category TEXT,
    stock INTEGER DEFAULT 0,
    reorder_point INTEGER DEFAULT 10,
    vendor_name TEXT DEFAULT 'ALFAIZ Istanbul Export Hub',
    price_usd REAL NOT NULL,
    description TEXT,
    image_url TEXT,
    variants_json TEXT DEFAULT '[]',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_code TEXT UNIQUE NOT NULL,
    user_id INTEGER,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    shipping_city TEXT,
    currency TEXT DEFAULT 'USD',
    subtotal_amount REAL DEFAULT 0,
    discount_amount REAL DEFAULT 0,
    total_amount REAL NOT NULL,
    amount_paid REAL DEFAULT 0,
    payment_method TEXT DEFAULT 'stripe',
    payment_provider TEXT,
    payment_ref TEXT,
    payment_status TEXT DEFAULT 'PENDING',
    status TEXT DEFAULT 'Pending Payment',
    exception_flag TEXT DEFAULT '',
    exception_note TEXT DEFAULT '',
    vendor_name TEXT DEFAULT 'ALFAIZ Istanbul Export Hub',
    stripe_session_id TEXT,
    carrier TEXT DEFAULT 'ALFAIZ Express Logistics',
    tracking_number TEXT,
    estimated_delivery TEXT DEFAULT '3-7 Business Days',
    tracking_history TEXT DEFAULT '[]',
    items_json TEXT DEFAULT '[]',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS webhook_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    processed_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sourcing_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    product_name TEXT NOT NULL,
    quantity INTEGER DEFAULT 1,
    target_budget TEXT,
    delivery_destination TEXT NOT NULL,
    shipping_speed TEXT,
    notes TEXT,
    media_files TEXT DEFAULT '[]',
    quoted_amount REAL,
    quoted_currency TEXT DEFAULT 'USD',
    quoted_eta TEXT,
    quote_status TEXT DEFAULT 'PENDING_REVIEW',
    order_id INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS support_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_code TEXT,
    channel TEXT,
    department TEXT,
    sender_name TEXT,
    sender_contact TEXT,
    subject TEXT,
    message TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function ensureOrderTrackingColumns() {
  ensureColumn('orders', 'shipping_city', 'TEXT');
  ensureColumn('orders', 'subtotal_amount', 'REAL DEFAULT 0');
  ensureColumn('orders', 'discount_amount', 'REAL DEFAULT 0');
  ensureColumn('orders', 'amount_paid', 'REAL DEFAULT 0');
  ensureColumn('orders', 'payment_method', "TEXT DEFAULT 'stripe'");
  ensureColumn('orders', 'exception_flag', "TEXT DEFAULT ''");
  ensureColumn('orders', 'exception_note', "TEXT DEFAULT ''");
  ensureColumn('orders', 'vendor_name', "TEXT DEFAULT 'ALFAIZ Istanbul Export Hub'");
  ensureColumn('orders', 'carrier', "TEXT DEFAULT 'ALFAIZ Express Logistics'");
  ensureColumn('orders', 'tracking_number', 'TEXT');
  ensureColumn('orders', 'estimated_delivery', "TEXT DEFAULT '3-7 Business Days'");
  ensureColumn('orders', 'tracking_history', "TEXT DEFAULT '[]'");
  ensureColumn('orders', 'items_json', "TEXT DEFAULT '[]'");
  ensureColumn('orders', 'stripe_session_id', 'TEXT');

  ensureColumn('products', 'reorder_point', 'INTEGER DEFAULT 10');
  ensureColumn('products', 'vendor_name', "TEXT DEFAULT 'ALFAIZ Istanbul Export Hub'");
  ensureColumn('products', 'variants_json', "TEXT DEFAULT '[]'");

  ensureColumn('sourcing_requests', 'quoted_amount', 'REAL');
  ensureColumn('sourcing_requests', 'quoted_currency', "TEXT DEFAULT 'USD'");
  ensureColumn('sourcing_requests', 'quoted_eta', 'TEXT');
  ensureColumn('sourcing_requests', 'quote_status', "TEXT DEFAULT 'PENDING_REVIEW'");
  ensureColumn('sourcing_requests', 'order_id', 'INTEGER');
}
ensureOrderTrackingColumns();

const PRODUCT_VARIANTS_MAP = {
  'Premium Turkish Suits for Men': [
    {
      label: 'Black',
      title: 'Eclipse Black Men Suit Made in Turkey Turkey Suits for Men',
      price_usd: 499.0,
      image_url: 'https://turningpointmaninfashion.com/cdn/shop/files/43fa3163-e118-4c39-93ce-0743c25148bf.png?v=1790635585&width=493',
      description: 'Discover the perfect fusion of tradition and bold modern style with our premium suits, expertly crafted in Turkey.'
    },
    {
      label: 'Black Lapel',
      title: 'Men Burgundy Tuxedo Black Lapel Suit',
      price_usd: 399.99,
      image_url: 'https://turningpointmaninfashion.com/cdn/shop/files/f9264eec-b92a-458f-800e-0caf0ec95b55.png?v=1790635789&width=493',
      description: 'Step into sophistication with our premium 4 Piece Burgundy Shimmer Tuxedo Suit with Black Lapel, expertly crafted in Turkey for the modern gentleman.'
    },
    {
      label: 'Ivory Mist',
      title: 'Ivory Mist Full Suit Made in Turkey',
      price_usd: 499.0,
      image_url: 'https://turningpointmaninfashion.com/cdn/shop/files/b1f2cda0-6e99-438d-972c-4ab8d885e833.png?v=1790635706&width=493',
      description: 'Discover the perfect fusion of tradition and bold modern style with our premium suits, expertly crafted in Turkey.'
    },
    {
      label: 'Obsidian and Ivory',
      title: 'Obsidian & Ivory Full Suit Made in Turkey',
      price_usd: 499.0,
      image_url: 'https://turningpointmaninfashion.com/cdn/shop/files/c4b52156-a933-4874-b0c8-803689e34ab1.png?v=1790635829&width=493',
      description: 'Discover the perfect fusion of tradition and bold modern style with our premium suits, expertly crafted in Turkey.'
    }
  ],
 'YAMA Classic Ribbed Crew Socks Warm Cream': [
    {
      label: 'Warm Cream',
      title: 'YAMA Classic Ribbed Crew Socks Warm Cream',
      price_usd: 12.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTpmZjEwMGQzN2Y1Zjg3YmFiOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTA5MjhmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Clean, minimalist, and effortlessly comfortable, the YAMA Classic Ribbed Crew Socks in Warm Cream add a refined touch to any outfit. Designed with a soft-touch ribbed knit that hugs the calf without pinching, finished with the embroidered YAMA emblem patch on the cuff.'
    },

    {
      label: 'Onyx Black',
      title: 'YAMA Classic Ribbed Crew Socks Onyx Black',
      price_usd: 12.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTo0ZjllMjY4NzVkZjI0M2NkOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTIyNDVmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Elevate your daily essentials with the YAMA Classic Ribbed Crew Socks in Onyx Black. Made from a soft, breathable combed cotton blend, these mid-calf socks feature a structured ribbed leg for a stay-up fit and the signature woven YAMA crest patch at the cuff. Ideal for dress shoes, boots, or casual sneakers.'
    },
    {
      label: 'Burgundy & Forest Green',
      title: 'YAMA Two-Tone Colorblock Crew Socks – Burgundy & Forest Green',
      price_usd: 14.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MToxYTI0MjMzOTI4NjMzMTU5OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMGZmYTRmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Add subtle contrast to your rotation with the YAMA Two-Tone Colorblock Crew Socks. Featuring a rich burgundy ribbed body paired with deep forest green heel and toe accents, these socks blend heritage colorways with everyday comfort and the signature YAMA woven patch.'
    },
    {
      label: 'Forest Green',
      title: 'YAMA Classic Ribbed Crew Socks – Forest Green',
      price_usd: 12.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTo3NThkOTg2NTgyZjU5ODJkOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTJiYjlmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Rich and versatile, the YAMA Classic Ribbed Crew Socks in Forest Green bring a subtle pop of earthy color to casual or smart-casual looks. Knitted from a breathable cotton-stretch blend with a supportive ribbed cuff and the signature YAMA emblem label.'
    },
    {
      label: 'Heather Grey',
      title: 'YAMA Everyday Low-Cut Ankle Socks – Heather Grey',
      price_usd: 9.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTo3NWNmY2E2ZjAzOGZlNTc1OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTAxYmZmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Soft, durable, and easy to match, the YAMA Everyday Low-Cut Ankle Socks in Heather Grey bring effortless comfort to your daily rotation. Featuring a subtle marled knit texture, gentle elastic ankle cuff, and the signature YAMA woven label.'
    }
  ],
  'Kayseri Handwoven Turkish Carpet (200x300 cm)': [
    {
      label: 'Warm Cream',
      title: 'YAMA Classic Ribbed Crew Socks – Warm Cream',
      price_usd: 12.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTpmZjEwMGQzN2Y1Zjg3YmFiOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTA5MjhmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Clean, minimalist, and effortlessly comfortable, the YAMA Classic Ribbed Crew Socks in Warm Cream add a refined touch to any outfit. Designed with a soft-touch ribbed knit that hugs the calf without pinching, finished with the embroidered YAMA emblem patch on the cuff.'
    },
    {
      label: 'Onyx Black',
      title: 'YAMA Classic Ribbed Crew Socks – Onyx Black',
      price_usd: 12.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTo0ZjllMjY4NzVkZjI0M2NkOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTIyNDVmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Elevate your daily essentials with the YAMA Classic Ribbed Crew Socks in Onyx Black. Made from a soft, breathable combed cotton blend, these mid-calf socks feature a structured ribbed leg for a stay-up fit and the signature woven YAMA crest patch at the cuff. Ideal for dress shoes, boots, or casual sneakers.'
    },
    {
      label: 'Burgundy & Forest Green',
      title: 'YAMA Two-Tone Colorblock Crew Socks – Burgundy & Forest Green',
      price_usd: 14.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MToxYTI0MjMzOTI4NjMzMTU5OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMGZmYTRmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Add subtle contrast to your rotation with the YAMA Two-Tone Colorblock Crew Socks. Featuring a rich burgundy ribbed body paired with deep forest green heel and toe accents, these socks blend heritage colorways with everyday comfort and the signature YAMA woven patch.'
    },
    {
      label: 'Forest Green',
      title: 'YAMA Classic Ribbed Crew Socks – Forest Green',
      price_usd: 12.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTo3NThkOTg2NTgyZjU5ODJkOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTJiYjlmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Rich and versatile, the YAMA Classic Ribbed Crew Socks in Forest Green bring a subtle pop of earthy color to casual or smart-casual looks. Knitted from a breathable cotton-stretch blend with a supportive ribbed cuff and the signature YAMA emblem label.'
    },
    {
      label: 'Heather Grey',
      title: 'YAMA Everyday Low-Cut Ankle Socks – Heather Grey',
      price_usd: 9.0,
      image_url: 'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTo3NWNmY2E2ZjAzOGZlNTc1OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTAxYmZmEAIYASIKaW1hZ2UvanBlZw==',
      description: 'Soft, durable, and easy to match, the YAMA Everyday Low-Cut Ankle Socks in Heather Grey bring effortless comfort to your daily rotation. Featuring a subtle marled knit texture, gentle elastic ankle cuff, and the signature YAMA woven label.'
    }
  ],
  'Gaziantep Pistachio Turkish Delight & Halva Gift Box (1kg)': [
    {
      label: 'Double Roasted Pistachio',
      title: 'Gaziantep Pistachio Turkish Delight & Halva Gift Box (1kg) — Double Pistachio',
      price_usd: 28.0,
      image_url: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?auto=format&fit=crop&w=1000&q=80',
      description: '1kg gift box packed with premium Gaziantep pistachio lokum and tahini halva.'
    },
    {
      label: 'Assorted Nut & Fruit Mix',
      title: 'Gaziantep Pistachio Turkish Delight & Halva Gift Box (1kg) — Assorted Mix',
      price_usd: 30.0,
      image_url: 'https://images.unsplash.com/photo-1508747703725-719777637510?auto=format&fit=crop&w=1000&q=80',
      description: '1kg export box combining pistachio delight, rose/nut bites, and roasted halva.'
    }
  ],
  'Aegean Cold-Pressed Extra Virgin Olive Oil (5L Tin)': [
    {
      label: '5L Export Tin',
      title: 'Aegean Cold-Pressed Extra Virgin Olive Oil (5L Tin) — 5L Tin',
      price_usd: 54.0,
      image_url: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=1000&q=80',
      description: '5-liter sealed metal tin of first cold-pressed Aegean extra virgin olive oil.'
    },
    {
      label: '3L Family & Retail Tin',
      title: 'Aegean Cold-Pressed Extra Virgin Olive Oil (5L Tin) — 3L Tin',
      price_usd: 36.0,
      image_url: 'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?auto=format&fit=crop&w=1000&q=80',
      description: '3-liter lighter export tin ideal for small households and sample retail orders.'
    }
  ],
  'Black Sea Roasted Hazelnuts & Sun-Dried Apricots Pack (2kg)': [
    {
      label: '2kg Combo Pack',
      title: 'Black Sea Roasted Hazelnuts & Sun-Dried Apricots Pack (2kg) — 2kg Pack',
      price_usd: 36.0,
      image_url: 'https://images.unsplash.com/photo-1508747703725-719777637510?auto=format&fit=crop&w=1000&q=80',
      description: '1kg Giresun roasted hazelnuts + 1kg natural sun-dried Malatya apricots.'
    },
    {
      label: '5kg Bulk Wholesale Bag',
      title: 'Black Sea Roasted Hazelnuts & Sun-Dried Apricots Pack (2kg) — 5kg Bulk',
      price_usd: 82.0,
      image_url: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?auto=format&fit=crop&w=1000&q=80',
      description: '5kg vacuum-sealed wholesale pack for cafes, bakeries, and resellers.'
    }
  ],
  'Inegol Luxury Living Room Sofa Set (3+2+1)': [
    {
      label: 'Emerald Velvet (3+2+1)',
      title: 'Inegol Luxury Living Room Sofa Set (3+2+1) — Emerald Velvet',
      price_usd: 1450.0,
      image_url: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=1000&q=80',
      description: 'Complete 3+2+1 living room sofa set with solid beechwood frame and plush velvet.'
    },
    {
      label: 'Warm Sand Linen (3+2+1)',
      title: 'Inegol Luxury Living Room Sofa Set (3+2+1) — Warm Sand Linen',
      price_usd: 1490.0,
      image_url: 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1000&q=80',
      description: 'Breathable sand-toned upholstery option for bright lounges and suites.'
    }
  ],
  'Iznik Hand-Painted Decorative Ceramic Bowl & Tile Set': [
    {
      label: 'Ottoman Cobalt & Turquoise',
      title: 'Iznik Hand-Painted Decorative Ceramic Bowl & Tile Set — Cobalt & Turquoise',
      price_usd: 64.0,
      image_url: 'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=1000&q=80',
      description: 'Hand-painted ceramic bowl and decorative tile in classic Iznik floral colors.'
    },
    {
      label: 'Floral Table Centerpiece',
      title: 'Iznik Hand-Painted Decorative Ceramic Bowl & Tile Set — Table Centerpiece',
      price_usd: 72.0,
      image_url: 'https://images.unsplash.com/photo-1616627561950-9f746e330187?auto=format&fit=crop&w=1000&q=80',
      description: 'Larger glazed ceramic serving piece for dining tables and display shelves.'
    }
  ],
  'Halal Herbal Olive & Argan Skincare & Haircare Bundle': [
    {
      label: 'Olive & Argan Daily Set',
      title: 'Halal Herbal Olive & Argan Skincare & Haircare Bundle — Daily Set',
      price_usd: 42.0,
      image_url: 'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?auto=format&fit=crop&w=1000&q=80',
      description: 'Gentle olive oil cleanser, argan hair serum, and herbal bar soap bundle.'
    },
    {
      label: 'Salon & Spa Refill Pack',
      title: 'Halal Herbal Olive & Argan Skincare & Haircare Bundle — Spa Pack',
      price_usd: 68.0,
      image_url: 'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=1000&q=80',
      description: 'Expanded bundle with extra botanical oil and shampoo for salons and gifting.'
    }
  ],
  'Afyon White Marble & Travertine Floor Tiles (10 sqm)': [
    {
      label: 'Polished Afyon White (10 sqm)',
      title: 'Afyon White Marble & Travertine Floor Tiles (10 sqm) — Polished White',
      price_usd: 380.0,
      image_url: 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1000&q=80',
      description: '10 sqm of polished Afyon marble tiles with fine natural veining.'
    },
    {
      label: 'Honed Travertine Stone (10 sqm)',
      title: 'Afyon White Marble & Travertine Floor Tiles (10 sqm) — Honed Travertine',
      price_usd: 360.0,
      image_url: 'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=1000&q=80',
      description: '10 sqm matte/honed travertine tiles for slip-resistant floors and patios.'
    }
  ],
  'Turkish Ceramic Sanitary Ware & Vanity Basin Set': [
    {
      label: 'Modern Countertop Basin Set',
      title: 'Turkish Ceramic Sanitary Ware & Vanity Basin Set — Countertop Set',
      price_usd: 210.0,
      image_url: 'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=1000&q=80',
      description: 'Glazed Turkish porcelain vanity basin with matching fixture hardware.'
    },
    {
      label: 'Full Vanity Cabinet & Basin',
      title: 'Turkish Ceramic Sanitary Ware & Vanity Basin Set — Full Vanity',
      price_usd: 340.0,
      image_url: 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1000&q=80',
      description: 'Complete bathroom vanity unit paired with ceramic basin for residential projects.'
    }
  ],
  'Istanbul Silk-Blend Modest Abaya & Hijab Set': [
    {
      label: 'Black',
      title: 'Black Embroidered Sleeves Abaya with Hidden Zipper – Turkish Abaya',
      price_usd: 68.99,
      image_url: 'https://istanbulstyles.com/cdn/shop/files/black-embroidered-sleeves-abaya-front.png?v=1785929796&width=1600',
      description: 'Tailored in Istanbul from soft, lightweight polyester, this floor-length abaya drapes cleanly from shoulder to hem with a modest, relaxed fit.'
    },
    {
      label: 'Blue',
      title: 'Blue Embroidered Sleeves Abaya with Hidden Zipper – Turkish Abaya',
      price_usd: 68.99,
      image_url: 'https://istanbulstyles.com/cdn/shop/files/2_b0b63ad4-1a6c-4048-8de4-5725d84d0641.png?v=1784548487&width=1600',
      description: 'Soft blue Lightweight polyester — breathable Approx. 145 cm (floor-length) and Full-length with embroidered cuffs.'
    },
    {
      label: 'Brown',
      title: 'Brown Rhinestone Trim Open Abaya with Bell Sleeves – Turkish Modest Abaya',
      price_usd: 82.0,
      image_url: 'https://istanbulstyles.com/cdn/shop/files/tasli-ferace-555oc-2038-kahve-369315-64-B_ec1dfd23-f391-46da-9095-95d9853ce5f1.jpg?v=1785842371&width=1600',
      description: 'Clean brown modest ensemble designed for special gatherings, prayers, and formal events.'
    },
    {
      label: 'brown base',
      title: 'Retro Paisley Print Belted Chiffon Modest Maxi Dress – Brown',
      price_usd: 57.99,
      image_url: 'https://istanbulstyles.com/cdn/shop/files/ytutd.png?v=1773412186&width=1600',
      description: 'This flowing maxi dress is crafted from lightweight, semi-sheer chiffon with a rich brown base and an intricate retro paisley and botanical print in warm terracotta, slate blue, and amber tones.'
    },
    {
      label: 'Beige',
      title: 'Beige Turkish Kimono Wrap Abaya, Long Sleeve Open Front Floor Length – Turkish Abaya',
      price_usd: 27.99,
      image_url: 'https://istanbulstyles.com/cdn/shop/files/ugluloo_d3aa1c75-dfaf-403a-9cc4-ae97ef1c0b02.png?v=1785855058&width=1600',
      description: 'The Istanbul Styles Kimono Wrap Abaya in beige combines effortless elegance with modest coverage.'
    }
  ]
};

db.prepare(`
UPDATE products
SET title = 'Premium Turkish Suits for Men',
    badge = 'Export Quality',
    category = 'Apparel & Textiles',
    price_usd = 48.00,
    description = 'Majestic Violet Full Suit Made in Turkey.',
    image_url = 'https://turningpointmaninfashion.com/cdn/shop/files/362ed1ac-efbf-4307-855d-b2c99cd97a46.png?v=1790860929&width=493'
WHERE title = 'Premium Turkish Suits for Men';
`).run();

function seedProductVariants() {
  const updateStmt = db.prepare('UPDATE products SET variants_json = ? WHERE id = ?');
  const allProds = db.prepare('SELECT id, title, variants_json FROM products').all();
  for (const p of allProds) {
    const matched = PRODUCT_VARIANTS_MAP[p.title];
    if (matched) {
      updateStmt.run(JSON.stringify(matched), p.id);
    }
  }
}

// Seed default catalog if products table is empty
const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
if (productCount === 0) {
  const insertProduct = db.prepare(`
    INSERT INTO products (title, badge, category, stock, price_usd, description, image_url, variants_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const seedItems = [
    [
      'Premium Turkish Suits for Men',
      'Export Quality',
      'Apparel & Textiles',
      59,
      499.00,
      'Majestic Violet Full Suit Made in Turkey.',
      'https://turningpointmaninfashion.com/cdn/shop/files/362ed1ac-efbf-4307-855d-b2c99cd97a46.png?v=1790860929&width=493'
    ],
   [
  'YAMA Classic Ribbed Crew Socks – Warm Cream',
  'Artisan',
  'Apparel & Textiles',
  12,
  12.0,
  'Clean, minimalist, and effortlessly comfortable, the YAMA Classic Ribbed Crew Socks in Warm Cream add a refined touch to any outfit. Designed with a soft-touch ribbed knit that hugs the calf without pinching, finished with the embroidered YAMA emblem patch on the cuff.',
  'https://lens.usercontent.google.com/banana?agsi=CmdnbG9iYWw6OjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDAwZWI6MTpmZjEwMGQzN2Y1Zjg3YmFiOjAwMDA1NWNmZWM3MDAyNmQ6MDAwMDA1MmM1OTkwMzM2ODowMDA2NjMzOTEwMTA5MjhmEAIYASIKaW1hZ2UvanBlZw=='
],
    [
      'Gaziantep Pistachio Turkish Delight & Halva Gift Box (1kg)',
      'Halal Certified',
      'Food & Beverages',
      100,
      28.0,
      'Authentic double-roasted Gaziantep pistachio lokum and sesame halva, sealed fresh for export.',
      'https://images.unsplash.com/photo-1578985545062-69928b1d9587?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Aegean Cold-Pressed Extra Virgin Olive Oil (5L Tin)',
      'Halal Certified',
      'Food & Beverages',
      75,
      54.0,
      'First cold-pressed Aegean olive oil with low acidity, packed in food-grade export tins.',
      'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Black Sea Roasted Hazelnuts & Sun-Dried Apricots Pack (2kg)',
      'Halal Certified',
      'Food & Beverages',
      80,
      36.0,
      'Premium Giresun hazelnuts paired with naturally sun-dried Malatya apricots, no added sugar.',
      'https://images.unsplash.com/photo-1508747703725-719777637510?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Inegol Luxury Living Room Sofa Set (3+2+1)',
      'Made in Turkey',
      'Home, Furniture & Personal Care',
      6,
      1450.0,
      'Solid beechwood frame crafted in Inegol with stain-resistant velvet upholstery for modern homes and hotels.',
      'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Iznik Hand-Painted Decorative Ceramic Bowl & Tile Set',
      'Handcrafted',
      'Home, Furniture & Personal Care',
      25,
      64.0,
      'Kiln-fired Kutahya and Iznik-style ceramic dining and wall decor featuring classic Ottoman floral patterns.',
      'https://images.unsplash.com/photo-1610701596007-11502861dcfa?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Halal Herbal Olive & Argan Skincare & Haircare Bundle',
      'Halal Friendly',
      'Home, Furniture & Personal Care',
      50,
      42.0,
      'Alcohol-free, paraben-free natural olive oil soap, shampoo, and nourishing serum formulated in Turkey.',
      'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Afyon White Marble & Travertine Floor Tiles (10 sqm)',
      'Wholesale',
      'Building & Industrial Goods',
      30,
      380.0,
      'Polished Afyonkarahisar natural marble slabs cut for luxury residential and commercial flooring.',
      'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Turkish Ceramic Sanitary Ware & Vanity Basin Set',
      'Export Grade',
      'Building & Industrial Goods',
      18,
      210.0,
      'Scratch-resistant glazed Turkish porcelain washbasin and fittings built to international export standards.',
      'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=1000&q=80'
    ],
    [
      'Istanbul Silk-Blend Modest Abaya & Hijab Set',
      'Export Quality',
      'Apparel & Textiles',
      40,
      78.0,
      'Flowing Turkish silk-blend modest abaya paired with a matching chiffon hijab for everyday and occasion wear.',
      'https://images.unsplash.com/photo-1583391733956-6c78276477e2?auto=format&fit=crop&w=1000&q=80'
    ]
  ];
  const tx = db.transaction((items) => {
    for (const item of items) {
      const variantsJson = JSON.stringify(PRODUCT_VARIANTS_MAP[item[0]] || []);
      insertProduct.run(...item, variantsJson);
    }
  });
  tx(seedItems);
}

seedProductVariants();

// Currency rates relative to USD for display & conversion
const CURRENCY_RATES = {
  USD: { rate: 1, symbol: '$', zeroDecimal: false },
  TRY: { rate: 50.9926, symbol: '₺', zeroDecimal: false },
  ETB: { rate: 162.0256, symbol: 'ETB ', zeroDecimal: false },
  EUR: { rate: 0.924156, symbol: '€', zeroDecimal: false },
  GBP: { rate: 0.7703125, symbol: '£', zeroDecimal: false },
  AED: { rate: 3.6725, symbol: 'AED ', zeroDecimal: false },
  SAR: { rate: 3.7613, symbol: 'SAR ', zeroDecimal: false },
  AUD: { rate: 1.5382, symbol: 'A$', zeroDecimal: false }
};

function toMinorUnits(amountMajor, currency) {
  const cur = (currency || 'USD').toUpperCase();
  const info = CURRENCY_RATES[cur] || CURRENCY_RATES.USD;
  return info.zeroDecimal ? Math.round(amountMajor) : Math.round(Number(amountMajor) * 100);
}

function parseProductVariants(variantsJson) {
  try {
    const parsed = JSON.parse(variantsJson || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function resolveVariantPriceUsd(product, rawItem) {
  const basePrice = Number(product.price_usd || 0);
  const baseImage = product.image_url || '';
  const variants = parseProductVariants(product.variants_json);
  if (!variants.length) {
    return { priceUsd: basePrice, title: product.title, label: '', image_url: baseImage };
  }

  const reqLabel = String(rawItem.variant_label || rawItem.label || '').trim().toLowerCase();
  const reqTitle = String(rawItem.variant_title || rawItem.title || '').trim().toLowerCase();
  const reqImg = String(rawItem.image_url || '').trim();
  const reqPrice = Number(rawItem.price_usd ?? rawItem.unit_price_usd ?? NaN);

  let matched = null;
  if (reqLabel) {
    matched = variants.find((v) => String(v.label || '').trim().toLowerCase() === reqLabel);
  }
  if (!matched && reqTitle) {
    matched = variants.find((v) => String(v.title || '').trim().toLowerCase() === reqTitle);
  }
  if (!matched && reqImg) {
    matched = variants.find((v) => String(v.image_url || '').trim() === reqImg);
  }
  if (!matched && Number.isFinite(reqPrice) && reqPrice > 0) {
    matched = variants.find((v) => Math.abs(Number(v.price_usd) - reqPrice) < 0.001);
  }

  if (matched && Number.isFinite(Number(matched.price_usd)) && Number(matched.price_usd) > 0) {
    return {
      priceUsd: Number(matched.price_usd),
      title: matched.title || product.title,
      label: matched.label || '',
      image_url: matched.image_url || reqImg || baseImage
    };
  }

  return { priceUsd: basePrice, title: product.title, label: '', image_url: reqImg || baseImage };
}

function parseOrderItems(itemsJson) {
  try {
    const parsed = JSON.parse(itemsJson || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendTrackingStep(orderId, status, location, note) {
  const idNum = Number(orderId);
  if (!idNum) return;
  const order = db.prepare('SELECT tracking_history FROM orders WHERE id = ?').get(idNum);
  if (!order) return;

  let history = [];
  try {
    history = JSON.parse(order.tracking_history || '[]');
    if (!Array.isArray(history)) history = [];
  } catch {
    history = [];
  }

  history.push({
    status,
    location: location || 'Istanbul International Hub, Turkey',
    note: note || `Shipment status updated to ${status}`,
    timestamp: new Date().toISOString()
  });

  db.prepare('UPDATE orders SET status = ?, tracking_history = ? WHERE id = ?')
    .run(status, JSON.stringify(history), idNum);
}

function parseTrackingHistory(order) {
  let history = [];
  try {
    history = JSON.parse(order.tracking_history || '[]');
    if (!Array.isArray(history)) history = [];
  } catch {
    history = [];
  }
  if (history.length === 0) {
    history.push({
      status: order.status || 'Order Created',
      location: 'Istanbul Fulfillment Center, Turkey',
      note:
        order.payment_status === 'PAID'
          ? 'Payment verified. Preparing export packaging.'
          : 'Order created. Awaiting payment confirmation.',
      timestamp: order.created_at || new Date().toISOString()
    });
  }
  return history;
}

// IMPORTANT: Register Stripe webhook route BEFORE express.json() so req.body is raw Buffer
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), (req, res) => {
  if (!stripe || !STRIPE_WEBHOOK_SECRET) {
    return res.status(500).json({ error: 'Stripe or STRIPE_WEBHOOK_SECRET is not configured.' });
  }

  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  const alreadyProcessed = db.prepare('SELECT event_id FROM webhook_events WHERE event_id = ?').get(event.id);
  if (alreadyProcessed) {
    return res.status(200).json({ received: true, duplicate: true });
  }
  db.prepare('INSERT INTO webhook_events (event_id, event_type) VALUES (?, ?)').run(event.id, event.type);

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const orderId = Number(session.metadata?.order_id || 0);
    const sourcingId = Number(session.metadata?.sourcing_id || 0);

    if (orderId) {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (order && order.payment_status !== 'PAID') {
        db.prepare(`
          UPDATE orders
          SET payment_status = 'PAID',
              status = 'Confirmed & Preparing',
              amount_paid = COALESCE(total_amount, amount_paid),
              stripe_session_id = ?
          WHERE id = ?
        `).run(session.id, orderId);

        appendTrackingStep(
          orderId,
          'Confirmed & Preparing',
          'Istanbul Warehouse, Turkey',
          'Stripe card payment confirmed. Preparing export dispatch.'
        );

        const items = parseOrderItems(order.items_json);
        const decStock = db.prepare('UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ?');
        for (const item of items) {
          if (item.product_id && item.qty > 0) {
            decStock.run(Number(item.qty), Number(item.product_id));
          }
        }
      }
    }

    if (sourcingId) {
      db.prepare(`
        UPDATE sourcing_requests
        SET quote_status = 'PAID',
            order_id = COALESCE(order_id, ?)
        WHERE id = ?
      `).run(orderId || null, sourcingId);
    }
  }

  return res.status(200).json({ received: true });
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(uploadsDir));

// Serve static client files
const clientDir = path.resolve(__dirname, '..', 'client');
app.use(express.static(clientDir));

// Auth middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'alfaiz-server', port: PORT });
});

// Auth: Register
app.post('/api/auth/register', (req, res) => {
  const { name, full_name, email, password, phone } = req.body || {};
  const displayName = String(full_name || name || '').trim();
  if (!displayName || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required.' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }
  const phoneValue = phone && String(phone).trim() ? String(phone).trim() : 'N/A';
  const passwordHash = bcrypt.hashSync(String(password), 10);
  const info = db
    .prepare('INSERT INTO users (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)')
    .run(displayName, normalizedEmail, phoneValue, passwordHash);

  const user = {
    id: info.lastInsertRowid,
    full_name: displayName,
    name: displayName,
    email: normalizedEmail,
    phone: phoneValue,
    role: 'customer'
  };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });
  res.status(201).json({ token, user });
});

// Auth: Login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  if (!row || !bcrypt.compareSync(String(password), row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const user = {
    id: row.id,
    full_name: row.full_name,
    name: row.full_name,
    email: row.email,
    phone: row.phone || 'N/A',
    role: 'customer'
  };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user });
});

// Auth: Current User
app.get('/api/auth/me', authenticateToken, (req, res) => {
  const row = db.prepare('SELECT id, full_name, email, phone FROM users WHERE id = ?').get(req.user.id);
  if (!row) return res.status(404).json({ error: 'User not found.' });
  res.json({ user: { ...row, name: row.full_name } });
});

// Products list
app.get('/api/products', (req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id ASC').all();
  res.json({ products });
});

// Create Stripe Checkout Session
app.post('/api/checkout/session', authenticateToken, async (req, res) => {
  try {
    if (!stripe) {
      return res.status(500).json({ error: 'STRIPE_SECRET_KEY is not configured in .env.' });
    }

    const { items = [], currency = 'USD', promoCode = '', shippingCity = '' } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Your cart is empty.' });
    }

    const cur = String(currency || 'USD').toUpperCase();
    const rateInfo = CURRENCY_RATES[cur] || CURRENCY_RATES.USD;

    let subtotalMajor = 0;
    const lineItems = [];
    const normalizedItems = [];

    for (const rawItem of items) {
      const productId = Number(rawItem.product_id || rawItem.id);
      const qty = Math.max(1, parseInt(rawItem.qty || rawItem.quantity || 1, 10));
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      if (!product) {
        return res.status(400).json({ error: `Product #${productId} not found.` });
      }
      if (product.stock < qty) {
        return res.status(400).json({ error: `Insufficient stock for ${product.title}.` });
      }

      const resolved = resolveVariantPriceUsd(product, rawItem);
      const unitMajor = Number((resolved.priceUsd * rateInfo.rate).toFixed(2));
      const unitAmountMinor = toMinorUnits(unitMajor, cur);
      subtotalMajor += unitMajor * qty;

      normalizedItems.push({
        product_id: product.id,
        title: resolved.title,
        variant_label: resolved.label,
        image_url: resolved.image_url,
        qty,
        unit_amount_major: unitMajor
      });
      lineItems.push({
        price_data: {
          currency: cur.toLowerCase(),
          product_data: {
            name: resolved.title,
            description: product.category || 'ALFAIZ Export Item'
          },
          unit_amount: unitAmountMinor
        },
        quantity: qty
      });
    }

    const codeUpper = String(promoCode || '').trim().toUpperCase();
    const discountMajor = codeUpper === 'ALFAIZ10' ? Number((subtotalMajor * 0.1).toFixed(2)) : 0;
    const totalMajor = Math.max(0.5, Number((subtotalMajor - discountMajor).toFixed(2)));

    if (discountMajor > 0 && subtotalMajor > 0) {
      const ratio = totalMajor / subtotalMajor;
      for (const li of lineItems) {
        const discountedUnitMajor = Number((Number(li.price_data.unit_amount / 100) * ratio).toFixed(2));
        li.price_data.unit_amount = Math.max(50, toMinorUnits(discountedUnitMajor, cur));
      }
    }

    const customerName = req.user.full_name || req.user.name || 'Customer';
    const orderCode = `ALF-${crypto.randomInt(10000, 99999)}`;
    const initialHistory = JSON.stringify([
      {
        status: 'Pending Payment',
        location: 'Istanbul Fulfillment Center, Turkey',
        note: 'Checkout session created. Awaiting Stripe card confirmation.',
        timestamp: new Date().toISOString()
      }
    ]);

    const orderInsert = db.prepare(`
      INSERT INTO orders (
        order_code, user_id, customer_name, customer_email, shipping_city,
        currency, subtotal_amount, discount_amount, total_amount,
        payment_method, payment_status, status, carrier, tracking_number,
        estimated_delivery, tracking_history, items_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'stripe', 'PENDING', 'Pending Payment', ?, ?, ?, ?, ?)
    `);

    const trackingNumber = `TRK-${crypto.randomInt(10000000, 99999999)}`;
    const info = orderInsert.run(
      orderCode,
      req.user.id,
      customerName,
      req.user.email || '',
      String(shippingCity || '').trim() || 'Global Delivery',
      cur,
      subtotalMajor,
      discountMajor,
      totalMajor,
      'ALFAIZ Express Logistics',
      trackingNumber,
      '3-7 Business Days',
      initialHistory,
      JSON.stringify(normalizedItems)
    );

    const orderId = info.lastInsertRowid;

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: req.user.email || undefined,
      line_items: lineItems,
      metadata: {
        order_id: String(orderId),
        order_code: orderCode,
        user_id: String(req.user.id)
      },
      success_url: `${PUBLIC_BASE_URL}/?order_id=${orderId}&order_code=${encodeURIComponent(orderCode)}&checkout=success`,
      cancel_url: `${PUBLIC_BASE_URL}/?order_id=${orderId}&order_code=${encodeURIComponent(orderCode)}&checkout=cancelled`
    });

    db.prepare('UPDATE orders SET stripe_session_id = ? WHERE id = ?').run(session.id, orderId);

    res.json({
      id: session.id,
      url: session.url,
      order_id: orderId,
      order_code: orderCode
    });
  } catch (err) {
    console.error('Stripe checkout session error:', err);
    res.status(500).json({ error: err.message || 'Failed to create checkout session.' });
  }
});

// Get single order by ID (authenticated)
app.get('/api/orders/:id', authenticateToken, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(req.params.id));
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (order.user_id && order.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized to view this order.' });
  }
  res.json({
    ...order,
    items: parseOrderItems(order.items_json),
    tracking_history: parseTrackingHistory(order)
  });
});

// Track order publicly by order_code (e.g., ALF-12345 or SRC-12345)
app.get('/api/orders/track/:code', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!code) {
    return res.status(400).json({ error: 'Order code is required.' });
  }

  const order = db.prepare(`
    SELECT id, order_code, status, payment_status, currency, total_amount, amount_paid,
           shipping_city, carrier, tracking_number, estimated_delivery,
           tracking_history, items_json, created_at
    FROM orders
    WHERE UPPER(order_code) = ?
  `).get(code);

  if (!order) {
    return res.status(404).json({ error: `No order found with code "${code}".` });
  }

  res.json({
    ...order,
    items: parseOrderItems(order.items_json),
    tracking_history: parseTrackingHistory(order)
  });
});

// List orders for signed-in user
app.get('/api/my-orders', authenticateToken, (req, res) => {
  const rows = db.prepare(`
    SELECT id, order_code, status, payment_status, currency, total_amount,
           shipping_city, carrier, tracking_number, estimated_delivery, items_json, created_at
    FROM orders
    WHERE user_id = ?
    ORDER BY id DESC
  `).all(req.user.id);

  const orders = rows.map((o) => ({
    ...o,
    items: parseOrderItems(o.items_json)
  }));

  res.json({ orders });
});

// Update carrier, tracking number, estimated delivery, or append a new shipment milestone
app.patch('/api/orders/:id/tracking', authenticateToken, (req, res) => {
  const { status, location, note, carrier, tracking_number, estimated_delivery } = req.body || {};
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(req.params.id));
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  db.prepare(`
    UPDATE orders
    SET carrier = COALESCE(?, carrier),
        tracking_number = COALESCE(?, tracking_number),
        estimated_delivery = COALESCE(?, estimated_delivery)
    WHERE id = ?
  `).run(
    carrier ? String(carrier).trim() : null,
    tracking_number ? String(tracking_number).trim() : null,
    estimated_delivery ? String(estimated_delivery).trim() : null,
    order.id
  );

  if (status && String(status).trim()) {
    appendTrackingStep(
      order.id,
      String(status).trim(),
      location ? String(location).trim() : 'Istanbul International Hub, Turkey',
      note ? String(note).trim() : `Shipment status updated to ${String(status).trim()}.`
    );
  }

  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
  res.json({
    ok: true,
    order: {
      ...updated,
      items: parseOrderItems(updated.items_json),
      tracking_history: parseTrackingHistory(updated)
    }
  });
});

// Custom sourcing request upload
const upload = multer({
  dest: uploadsDir,
  limits: { fileSize: 25 * 1024 * 1024 }
});

app.post('/api/sourcing', authenticateToken, upload.array('media', 8), (req, res) => {
  const { product_name, quantity, target_budget, delivery_destination, shipping_speed, notes } = req.body || {};
  if (!product_name || !delivery_destination) {
    return res.status(400).json({ error: 'Product name and delivery destination are required.' });
  }
  const files = (req.files || []).map((f) => `/uploads/${f.filename}`);
  const info = db.prepare(`
    INSERT INTO sourcing_requests (
      user_id, product_name, quantity, target_budget, delivery_destination, shipping_speed, notes, media_files, quote_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW')
  `).run(
    req.user.id,
    String(product_name).trim(),
    Math.max(1, parseInt(quantity || 1, 10)),
    String(target_budget || '').trim(),
    String(delivery_destination).trim(),
    String(shipping_speed || 'Express VIP Courier (2-4 Days)').trim(),
    String(notes || '').trim(),
    JSON.stringify(files)
  );
  res.status(201).json({ ok: true, id: info.lastInsertRowid, quote_status: 'PENDING_REVIEW', files });
});

// List sourcing requests for signed-in user
app.get('/api/my-sourcing', authenticateToken, (req, res) => {
  const items = db.prepare(`
    SELECT * FROM sourcing_requests
    WHERE user_id = ?
    ORDER BY id DESC
  `).all(req.user.id);
  res.json({ sourcingRequests: items });
});

// Admin: Set quote (amount, currency, ETA) on a custom sourcing request
app.post('/api/sourcing/:id/quote', requireAdminPasskey, (req, res) => {
  const sourcingId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM sourcing_requests WHERE id = ?').get(sourcingId);
  if (!existing) {
    return res.status(404).json({ error: 'Sourcing request not found.' });
  }

  const { quoted_amount, currency = 'USD', eta } = req.body || {};
  const amountNum = Number(quoted_amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return res.status(400).json({ error: 'Valid quoted_amount greater than 0 is required.' });
  }

  const cur = String(currency || 'USD').toUpperCase().trim();
  const etaText = String(eta || existing.shipping_speed || '5-10 Business Days').trim();

  db.prepare(`
    UPDATE sourcing_requests
    SET quoted_amount = ?,
        quoted_currency = ?,
        quoted_eta = ?,
        quote_status = 'AWAITING_PAYMENT'
    WHERE id = ?
  `).run(amountNum, cur, etaText, sourcingId);

  const updated = db.prepare('SELECT * FROM sourcing_requests WHERE id = ?').get(sourcingId);
  res.json({ ok: true, sourcingRequest: updated });
});

// Customer/User: Create Stripe Checkout Session for a quoted sourcing request ("Pay Now")
app.post('/api/sourcing/:id/checkout', authenticateToken, async (req, res) => {
  try {
    if (!stripe) {
      return res.status(500).json({ error: 'STRIPE_SECRET_KEY is not configured in .env.' });
    }

    const sourcingId = Number(req.params.id);
    const reqRow = db.prepare('SELECT * FROM sourcing_requests WHERE id = ?').get(sourcingId);
    if (!reqRow) {
      return res.status(404).json({ error: 'Sourcing request not found.' });
    }
    if (reqRow.user_id && reqRow.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized for this sourcing request.' });
    }
    if (reqRow.quote_status === 'PAID') {
      return res.status(400).json({ error: 'This sourcing quote is already paid.' });
    }

    const amountMajor = Number(reqRow.quoted_amount || 0);
    if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
      return res.status(400).json({ error: 'Quote amount has not been set by admin yet.' });
    }

    const cur = String(reqRow.quoted_currency || 'USD').toUpperCase();
    const unitAmountMinor = Math.max(50, toMinorUnits(amountMajor, cur));
    const orderCode = `SRC-${crypto.randomInt(10000, 99999)}`;
    const trackingNumber = `TRK-${crypto.randomInt(10000000, 99999999)}`;
    const etaText = reqRow.quoted_eta || reqRow.shipping_speed || '5-10 Business Days';

    const initialHistory = JSON.stringify([
      {
        status: 'Awaiting Payment',
        location: 'Istanbul Sourcing Desk, Turkey',
        note: `Quote approved for ${amountMajor.toFixed(2)} ${cur}. Stripe checkout session created.`,
        timestamp: new Date().toISOString()
      }
    ]);

    let firstMediaUrl = '';
    try {
      const mediaArr = JSON.parse(reqRow.media_files || '[]');
      if (Array.isArray(mediaArr) && mediaArr[0]) firstMediaUrl = mediaArr[0];
    } catch {
      firstMediaUrl = '';
    }

    const normalizedItems = [
      {
        product_id: null,
        title: `Custom Sourcing: ${reqRow.product_name} (x${reqRow.quantity || 1})`,
        image_url: firstMediaUrl,
        qty: reqRow.quantity || 1,
        unit_amount_major: amountMajor
      }
    ];

    const info = db.prepare(`
      INSERT INTO orders (
        order_code, user_id, customer_name, customer_email, shipping_city,
        currency, subtotal_amount, discount_amount, total_amount,
        payment_method, payment_status, status, carrier, tracking_number,
        estimated_delivery, tracking_history, items_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'stripe', 'PENDING', 'Awaiting Payment', ?, ?, ?, ?, ?)
    `).run(
      orderCode,
      reqRow.user_id || req.user.id,
      req.user.full_name || req.user.name || 'Customer',
      req.user.email || '',
      reqRow.delivery_destination || 'Global Delivery',
      cur,
      amountMajor,
      amountMajor,
      'ALFAIZ Custom Sourcing Logistics',
      trackingNumber,
      etaText,
      initialHistory,
      JSON.stringify(normalizedItems)
    );

    const orderId = info.lastInsertRowid;
    db.prepare(`
      UPDATE sourcing_requests
      SET order_id = ?, quote_status = 'AWAITING_PAYMENT'
      WHERE id = ?
    `).run(orderId, sourcingId);

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: req.user.email || undefined,
      line_items: [
        {
          price_data: {
            currency: cur.toLowerCase(),
            product_data: {
              name: `Custom Order ${orderCode} — ${reqRow.product_name}`,
              description: `Qty: ${reqRow.quantity || 1} | Destination: ${reqRow.delivery_destination}`
            },
            unit_amount: unitAmountMinor
          },
          quantity: 1
        }
      ],
      metadata: {
        order_id: String(orderId),
        order_code: orderCode,
        sourcing_id: String(sourcingId),
        user_id: String(req.user.id)
      },
      success_url: `${PUBLIC_BASE_URL}/?order_id=${orderId}&order_code=${encodeURIComponent(orderCode)}&sourcing_id=${sourcingId}&checkout=success`,
      cancel_url: `${PUBLIC_BASE_URL}/?order_id=${orderId}&order_code=${encodeURIComponent(orderCode)}&sourcing_id=${sourcingId}&checkout=cancelled`
    });

    db.prepare('UPDATE orders SET stripe_session_id = ? WHERE id = ?').run(session.id, orderId);

    res.json({
      id: session.id,
      url: session.url,
      checkout_url: session.url,
      order_id: orderId,
      order_code: orderCode,
      sourcing_id: sourcingId
    });
  } catch (err) {
    console.error('Sourcing checkout session error:', err);
    res.status(500).json({ error: err.message || 'Failed to create sourcing checkout session.' });
  }
});

// Admin passkey guard & endpoints for admin.html
function requireAdminPasskey(req, res, next) {
  const provided = String(req.headers['x-admin-passkey'] || '').trim();
  if (!provided || provided !== ADMIN_PASSKEY) {
    return res.status(401).json({ error: 'Invalid passkey.' });
  }
  return next();
}

app.get('/api/admin/overview', requireAdminPasskey, (req, res) => {
  const rawOrders = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
  const orders = rawOrders.map((o) => {
    const exception_alerts = [];
    if (o.exception_flag) {
      exception_alerts.push({
        type: o.exception_flag,
        message: o.exception_note || `Order flagged with ${o.exception_flag}`
      });
    }
    return { ...o, items: parseOrderItems(o.items_json), exception_alerts };
  });
  const users = db.prepare('SELECT id, full_name, email, phone, created_at FROM users ORDER BY id DESC').all();
  const products = db.prepare('SELECT * FROM products ORDER BY id ASC').all();
  const sourcingRequests = db.prepare('SELECT * FROM sourcing_requests ORDER BY id DESC').all();
  const tickets = db.prepare('SELECT * FROM support_requests ORDER BY id DESC').all();
  res.json({ orders, users, products, sourcingRequests, tickets });
});

// Admin: update order milestone, payment_status, location & exception fields
app.patch('/api/admin/orders/:id/tracking', requireAdminPasskey, (req, res) => {
  const orderId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!existing) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  const body = req.body || {};
  const nextStatus = String(body.status || body.milestone || existing.status || 'Pending').trim();
  const nextPayment = String(body.payment_status || existing.payment_status || 'PENDING').toUpperCase().trim();
  const location = String(body.location || 'Istanbul International Hub, Turkey').trim();
  const excFlag = body.exception_flag !== undefined ? String(body.exception_flag).trim() : (existing.exception_flag || '');
  const excNote = body.exception_note !== undefined ? String(body.exception_note).trim() : (existing.exception_note || '');
  const note = String(body.note || excNote || `Shipment status updated to ${nextStatus}.`).trim();
  const amountPaid = nextPayment === 'PAID'
    ? Number(existing.total_amount || 0)
    : (body.amount_paid !== undefined ? Number(body.amount_paid) : Number(existing.amount_paid || 0));

  db.prepare(`
    UPDATE orders
    SET status = ?,
        payment_status = ?,
        amount_paid = ?,
        exception_flag = ?,
        exception_note = ?
    WHERE id = ?
  `).run(nextStatus, nextPayment, amountPaid, excFlag, excNote, orderId);

  appendTrackingStep(orderId, nextStatus, location, note);

  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  return res.json({
    ok: true,
    order: { ...updated, items: parseOrderItems(updated.items_json), tracking_history: parseTrackingHistory(updated) }
  });
});

// Admin: update product stock and reorder_point
app.patch('/api/admin/products/:id/inventory', requireAdminPasskey, (req, res) => {
  const prodId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
  if (!existing) {
    return res.status(404).json({ error: 'Product not found.' });
  }

  const body = req.body || {};
  const stock = Math.max(0, Number(body.stock ?? existing.stock ?? 0));
  const reorderPoint = Math.max(0, Number(body.reorder_point ?? existing.reorder_point ?? 10));

  db.prepare('UPDATE products SET stock = ?, reorder_point = ? WHERE id = ?').run(stock, reorderPoint, prodId);
  return res.json({ ok: true, id: prodId, stock, reorder_point: reorderPoint });
});

// Admin: update product extra gallery images & variants
app.patch('/api/admin/products/:id/variants', requireAdminPasskey, (req, res) => {
  const prodId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
  if (!existing) {
    return res.status(404).json({ error: 'Product not found.' });
  }
  const variants = Array.isArray(req.body?.variants) ? req.body.variants : [];
  db.prepare('UPDATE products SET variants_json = ? WHERE id = ?').run(JSON.stringify(variants), prodId);
  return res.json({ ok: true, id: prodId, variants });
});

app.delete('/api/admin/:table/:id', requireAdminPasskey, (req, res) => {
  const allowedTables = ['orders', 'users', 'products', 'sourcing_requests', 'support_requests'];
  const table = String(req.params.table || '');
  const id = Number(req.params.id);
  if (!allowedTables.includes(table) || !id) {
    return res.status(400).json({ error: 'Invalid table or ID.' });
  }
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  res.json({ ok: true });
});

function writeEnvPasskey(filePath, passkey) {
  if (!fs.existsSync(filePath)) return;
  let envText = fs.readFileSync(filePath, 'utf8');
  if (/^ADMIN_PASSKEY=.*/m.test(envText)) {
    envText = envText.replace(/^ADMIN_PASSKEY=.*/m, `ADMIN_PASSKEY=${passkey}`);
  } else {
    envText = `${envText.trimEnd()}\nADMIN_PASSKEY=${passkey}\n`;
  }
  fs.writeFileSync(filePath, envText, 'utf8');
}

app.post('/api/admin/change-passkey', requireAdminPasskey, (req, res) => {
  const newPasskey = String((req.body && req.body.newPasskey) || '').trim();
  if (newPasskey.length < 6) {
    return res.status(400).json({ error: 'Passkey must be at least 6 characters.' });
  }
  ADMIN_PASSKEY = newPasskey;
  process.env.ADMIN_PASSKEY = newPasskey;
  writeEnvPasskey(serverEnvPath, newPasskey);
  writeEnvPasskey(rootEnvPath, newPasskey);
  res.json({ ok: true });
});

app.get('/track.html', (req, res) => {
  const clientTrack = path.resolve(__dirname, '..', 'client', 'track.html');
  const publicTrack = path.resolve(__dirname, '..', 'public', 'track.html');
  if (fs.existsSync(clientTrack)) return res.sendFile(clientTrack);
  if (fs.existsSync(publicTrack)) return res.sendFile(publicTrack);
  return res.status(404).send('track.html hin argamne.');
});

app.listen(PORT, () => {
  console.log(`ALFAIZ server running on http://localhost:${PORT}`);
});