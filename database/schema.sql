CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    store_name TEXT NOT NULL DEFAULT 'MEJAPASS Cafe & Eatery',
    wa_footer TEXT NOT NULL DEFAULT 'Terima kasih telah berkunjung ke MEJAPASS.',
    admin_reg_token TEXT NOT NULL DEFAULT 'MEJAPASS-2026',
    force_takeaway INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'kasir' CHECK (role IN ('kasir', 'lapangan', 'dapur', 'kepala_admin', 'owner')),
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_code TEXT NOT NULL UNIQUE,
    table_number INTEGER NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'empty' CHECK (status IN ('empty', 'occupied', 'cleaning', 'inactive')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Makanan', 'Minuman', 'Cemilan', 'Snack')),
    price INTEGER NOT NULL CHECK (price >= 0),
    is_available INTEGER NOT NULL DEFAULT 1,
    image_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS menu_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_id INTEGER NOT NULL,
    image_url TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'gdrive',
    is_primary INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (menu_id) REFERENCES menu_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_code TEXT NOT NULL UNIQUE,
    barcode_code TEXT NOT NULL UNIQUE,
    table_number INTEGER,
    order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK (order_type IN ('dine_in', 'take_away', 'kasir')),
    bill_mode TEXT NOT NULL DEFAULT 'single' CHECK (bill_mode IN ('single', 'split')),
    customer_name TEXT NOT NULL,
    customer_wa TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'qris' CHECK (payment_method IN ('qris', 'kasir', 'cash')),
    payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid')),
    kitchen_status TEXT NOT NULL DEFAULT 'queued' CHECK (kitchen_status IN ('queued', 'cooking', 'done')),
    is_addon INTEGER NOT NULL DEFAULT 0,
    total_amount INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    menu_id INTEGER,
    item_name TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    note TEXT NOT NULL DEFAULT '',
    split_person TEXT NOT NULL DEFAULT '',
    is_addon INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS waitlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    pax INTEGER NOT NULL DEFAULT 2 CHECK (pax > 0),
    customer_wa TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'seated', 'cancelled')),
    assigned_table INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS store_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO store_settings (setting_key, setting_value) VALUES
('store_name', 'MEJAPASS Kedai Utama'),
('qris_label', 'QRIS MEJAPASS OFFICIAL'),
('receipt_note', 'Terima kasih telah berkunjung ke MEJAPASS!');