-- المخازن والصناديق والموردون
CREATE TABLE warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT INTO warehouses (name, is_default) VALUES ('المخزن الرئيسي', 1);

CREATE TABLE cash_boxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  opening_iqd REAL NOT NULL DEFAULT 0,
  opening_usd REAL NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);
INSERT INTO cash_boxes (name, is_default) VALUES ('الصندوق الرئيسي', 1);

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,       -- كود المورد (يظهر بدل MK للطلبات غير الموجودة بالمخزن)
  phone TEXT,
  default_box_id INTEGER,
  auto_discount_pct REAL NOT NULL DEFAULT 0,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- المنتجات (نفس حقول البرنامج الحالي بلا الدرزن)
CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  alt_code TEXT,
  name TEXT NOT NULL,
  supplier_id INTEGER REFERENCES suppliers(id),
  pack_size INTEGER NOT NULL DEFAULT 1,
  sell_unit TEXT NOT NULL DEFAULT 'carton',        -- carton | piece
  unit_cost REAL NOT NULL DEFAULT 0,               -- كلفة القطعة بعملتها
  unit_cost_currency TEXT NOT NULL DEFAULT 'IQD',  -- IQD | USD
  usd_rate_snapshot REAL,
  expenses_iqd INTEGER NOT NULL DEFAULT 0,         -- مصاريف تقديرية للكارتون
  actual_expenses_iqd INTEGER NOT NULL DEFAULT 0,  -- مصاريف فعلية للكارتون
  delivery_cost_iqd INTEGER NOT NULL DEFAULT 0,
  has_custom_delivery INTEGER NOT NULL DEFAULT 0,
  cost_iqd INTEGER NOT NULL DEFAULT 0,             -- كلفة الكارتون بالدينار
  sell_price_iqd INTEGER NOT NULL DEFAULT 0,       -- سعر بيع الكارتون
  unit_price_iqd INTEGER NOT NULL DEFAULT 0,       -- سعر بيع القطعة
  discount_iqd INTEGER NOT NULL DEFAULT 0,
  forced_discount INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 0,            -- حد النواقص بالكراتين
  auto_disable_at_zero INTEGER NOT NULL DEFAULT 0,
  exclude_negative_orders INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_archived INTEGER NOT NULL DEFAULT 0,
  archived_sku TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_products_supplier ON products(supplier_id);
CREATE INDEX idx_products_name ON products(name);
CREATE INDEX idx_products_alt ON products(alt_code);

CREATE TABLE product_price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  user_id INTEGER,
  old_cost INTEGER, new_cost INTEGER,
  old_sell INTEGER, new_sell INTEGER,
  old_unit INTEGER, new_unit INTEGER,
  source TEXT
);
CREATE INDEX idx_pph_product ON product_price_history(product_id);

-- المخزون: الرصيد بالكراتين والقطع المفتوحة لكل مخزن
CREATE TABLE stock_balance (
  product_id INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  cartons INTEGER NOT NULL DEFAULT 0,
  loose_pieces INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, warehouse_id)
);

-- دفعات الكلفة (الأقدم أولاً) بالقطع
CREATE TABLE inventory_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  source_type TEXT NOT NULL,
  source_id INTEGER,
  received_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  qty_in INTEGER NOT NULL,
  qty_left INTEGER NOT NULL,
  piece_cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX idx_batches_fifo ON inventory_batches(product_id, warehouse_id, qty_left, id);

-- كل حركة مخزنية (الرصيد = مجموعها دائماً)
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  product_id INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  type TEXT NOT NULL,
  qty_pieces INTEGER NOT NULL DEFAULT 0,
  cartons_delta INTEGER NOT NULL DEFAULT 0,
  loose_delta INTEGER NOT NULL DEFAULT 0,
  cost_iqd REAL NOT NULL DEFAULT 0,
  ref_type TEXT,
  ref_id INTEGER,
  user_id INTEGER,
  notes TEXT
);
CREATE INDEX idx_mov_product ON stock_movements(product_id, warehouse_id);
CREATE INDEX idx_mov_at ON stock_movements(at);
CREATE INDEX idx_mov_ref ON stock_movements(ref_type, ref_id);
CREATE INDEX idx_mov_type_at ON stock_movements(type, at);

-- الزبائن
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  phone2 TEXT,
  province TEXT,
  city TEXT,
  address TEXT,
  notes TEXT,
  channel TEXT NOT NULL DEFAULT 'online',         -- online | offline (زبون المحل)
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX idx_customers_phone ON customers(phone);
CREATE INDEX idx_customers_phone2 ON customers(phone2);

-- الطلب = مادة واحدة (كل كارتون طلب مستقل بوصل، والقطع طلب واحد) مثل البرنامج الحالي
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code INTEGER NOT NULL UNIQUE,              -- رقم الطلب = رقم الوصل
  cart_id TEXT,                                    -- يجمع طلبات السلة/الفاتورة الواحدة
  channel TEXT NOT NULL DEFAULT 'online',          -- online (توصيل) | offline (نقطة بيع)
  status TEXT NOT NULL DEFAULT 'PENDING',          -- PENDING وارد | CREATED معالجة | DELAYED مؤجل | SENT مرسل | ARRIVED واصل | RETURNED راجع | CANCELLED ملغي | TRANSFERRED محول
  customer_id INTEGER REFERENCES customers(id),
  cust_name TEXT, phone TEXT, phone2 TEXT, province TEXT, city TEXT, address TEXT,
  warehouse_id INTEGER REFERENCES warehouses(id),
  carrier TEXT NOT NULL DEFAULT 'ALBARQ',          -- ALBARQ | PRIME | NONE
  product_id INTEGER NOT NULL REFERENCES products(id),
  sku TEXT, product_name TEXT,
  supplier_code TEXT,                              -- رمز مورد المادة وقت الطلب
  order_prefix TEXT,                               -- MK أو رمز المورد وقت الإنشاء
  is_piece_sale INTEGER NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL DEFAULT 1,                  -- كراتين
  total_pieces INTEGER NOT NULL DEFAULT 0,         -- لبيع القطع
  pack_size INTEGER NOT NULL DEFAULT 1,
  unit_price_iqd INTEGER NOT NULL DEFAULT 0,       -- سعر الكارتون
  subtotal_iqd INTEGER NOT NULL DEFAULT 0,
  discount_iqd INTEGER NOT NULL DEFAULT 0,
  advance_iqd INTEGER NOT NULL DEFAULT 0,          -- عربون (مخصوم من المبلغ)
  total_iqd INTEGER NOT NULL DEFAULT 0,            -- مبلغ الوصل
  delivery_fee_iqd INTEGER NOT NULL DEFAULT 0,     -- أجرة التوصيل (كلفة علينا)
  cost_iqd REAL NOT NULL DEFAULT 0,                -- كلفة الأقدم أولاً وقت الطلب
  internal_note TEXT,                              -- ملاحظة داخلية (تمنع الترحيل)
  product_info TEXT,                               -- ملاحظة الكشف (تظهر بملف الشركة)
  batch_id INTEGER,                                -- كشف التجهيز
  is_supplied INTEGER NOT NULL DEFAULT 0,          -- مجهّز
  supplied_at TEXT, supplied_by INTEGER,
  pending_return INTEGER NOT NULL DEFAULT 0,       -- بانتظار تدقيق الراجع
  pending_return_at TEXT, pending_return_by INTEGER,
  sent_at TEXT, arrived_at TEXT, returned_at TEXT, cancelled_at TEXT,
  settlement_id INTEGER,                           -- تسوية الواصل
  return_settlement_id INTEGER,                    -- تسوية المرتجع
  payment_type TEXT,                               -- نقطة البيع: CASH | CREDIT
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  is_archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_orders_status ON orders(status, created_at);
CREATE INDEX idx_orders_product_status ON orders(product_id, status, created_at);
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE INDEX idx_orders_phone ON orders(phone);
CREATE INDEX idx_orders_cart ON orders(cart_id);
CREATE INDEX idx_orders_batch ON orders(batch_id);
CREATE INDEX idx_orders_settlement ON orders(settlement_id);
CREATE INDEX idx_orders_created ON orders(created_at);
CREATE INDEX idx_orders_pending_return ON orders(pending_return) WHERE pending_return = 1;

CREATE TABLE order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  type TEXT NOT NULL,
  from_status TEXT, to_status TEXT,
  user_id INTEGER,
  details TEXT
);
CREATE INDEX idx_events_order ON order_events(order_id);

CREATE TABLE order_seq (id INTEGER PRIMARY KEY CHECK (id = 1), last_code INTEGER NOT NULL);
INSERT INTO order_seq (id, last_code) VALUES (1, 100000);

-- كشوفات التجهيز (تُنشأ عند الترحيل)
CREATE TABLE shipment_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_number INTEGER NOT NULL UNIQUE,
  carrier TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER,
  orders_count INTEGER NOT NULL DEFAULT 0,
  total_iqd INTEGER NOT NULL DEFAULT 0,
  printed_at TEXT,
  file_name TEXT
);

-- التسويات: ARRIVAL واصل (من أكواد الشركة) | RETURN مرتجع
CREATE TABLE settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_number INTEGER NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'ARRIVAL',
  carrier TEXT,
  statement_no TEXT,                               -- رقم كشف الشركة
  status TEXT NOT NULL DEFAULT 'PENDING',          -- PENDING | PAID | UNDONE
  orders_count INTEGER NOT NULL DEFAULT 0,
  gross_total_iqd INTEGER NOT NULL DEFAULT 0,
  delivery_fee_total_iqd INTEGER NOT NULL DEFAULT 0,
  net_total_iqd INTEGER NOT NULL DEFAULT 0,
  received_iqd INTEGER,                            -- المستلم فعلاً (إن اختلف)
  box_id INTEGER REFERENCES cash_boxes(id),
  cash_tx_id INTEGER,
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  approved_by INTEGER, approved_at TEXT
);
CREATE TABLE settlement_orders (
  settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  total_iqd INTEGER NOT NULL DEFAULT 0,
  fee_iqd INTEGER NOT NULL DEFAULT 0,
  net_iqd INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (settlement_id, order_id)
);
CREATE INDEX idx_setorders_order ON settlement_orders(order_id);

-- ذمم زبائن نقطة البيع: التسديد والسماح
CREATE TABLE customer_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  amount_iqd INTEGER NOT NULL,                     -- + تسديد / - إرجاع
  is_waiver INTEGER NOT NULL DEFAULT 0,            -- سماح
  currency TEXT NOT NULL DEFAULT 'IQD',
  amount_currency REAL,
  rate REAL,
  box_id INTEGER REFERENCES cash_boxes(id),
  cash_tx_id INTEGER,
  notes TEXT,
  user_id INTEGER
);
CREATE INDEX idx_cpay_customer ON customer_payments(customer_id);

-- المالية: الصندوق بعملتين، والحركة بعملتها
CREATE TABLE cash_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  box_id INTEGER NOT NULL REFERENCES cash_boxes(id),
  currency TEXT NOT NULL DEFAULT 'IQD',
  amount REAL NOT NULL,                            -- + داخل / - خارج
  type TEXT NOT NULL,                              -- DEPOSIT WITHDRAW TRANSFER_IN TRANSFER_OUT EXPENSE SETTLEMENT SALE_RECEIPT REFUND SUPPLIER_PAYMENT ADVANCE EXCHANGE OPENING
  category TEXT,                                   -- للمصاريف: RENT WORKERS ADS TRANSPORT REMITTANCE OTHER
  ref_type TEXT, ref_id INTEGER,
  counter_tx_id INTEGER,
  notes TEXT,
  user_id INTEGER,
  is_void INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_cashtx_box ON cash_tx(box_id, at);
CREATE INDEX idx_cashtx_type ON cash_tx(type, at);
CREATE INDEX idx_cashtx_ref ON cash_tx(ref_type, ref_id);

-- المشتريات
CREATE TABLE purchase_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number INTEGER NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  receipt_code TEXT,                               -- كود الاستلام
  invoice_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  usd_rate REAL NOT NULL DEFAULT 1500,
  warehouse_id INTEGER REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'DRAFT',            -- DRAFT | CONFIRMED | CANCELLED
  receipt_status TEXT NOT NULL DEFAULT 'NOT_RECEIVED', -- NOT_RECEIVED | PARTIAL | RECEIVED
  payment_status TEXT NOT NULL DEFAULT 'UNPAID',   -- UNPAID | PARTIAL | PAID
  total_iqd INTEGER NOT NULL DEFAULT 0,
  total_usd REAL NOT NULL DEFAULT 0,
  paid_iqd INTEGER NOT NULL DEFAULT 0,
  paid_usd REAL NOT NULL DEFAULT 0,
  landed_iqd INTEGER NOT NULL DEFAULT 0,           -- مصاريف موزعة على البضاعة (نقل/حوالة)
  notes TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  confirmed_at TEXT, confirmed_by INTEGER
);
CREATE INDEX idx_pinv_supplier ON purchase_invoices(supplier_id);
CREATE TABLE purchase_invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  is_pieces INTEGER NOT NULL DEFAULT 0,            -- شراء بالقطعة
  qty INTEGER NOT NULL DEFAULT 0,                  -- كراتين (أو قطع إن is_pieces)
  pack_size INTEGER NOT NULL DEFAULT 1,
  currency TEXT NOT NULL DEFAULT 'IQD',
  unit_cost REAL NOT NULL DEFAULT 0,               -- سعر القطعة بعملتها (صافي بعد الخصم)
  discount_pct REAL NOT NULL DEFAULT 0,
  carton_cost REAL NOT NULL DEFAULT 0,             -- سعر الكارتون بعملتها
  line_total REAL NOT NULL DEFAULT 0,              -- بعملتها
  qty_received INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_pitems_inv ON purchase_invoice_items(invoice_id);
CREATE INDEX idx_pitems_product ON purchase_invoice_items(product_id);
CREATE TABLE purchase_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  user_id INTEGER, notes TEXT
);
CREATE TABLE purchase_receipt_items (
  receipt_id INTEGER NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES purchase_invoice_items(id),
  product_id INTEGER NOT NULL,
  qty INTEGER NOT NULL
);
CREATE TABLE supplier_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  currency TEXT NOT NULL DEFAULT 'IQD',
  amount REAL NOT NULL,
  rate REAL,
  amount_iqd INTEGER NOT NULL DEFAULT 0,
  is_discount INTEGER NOT NULL DEFAULT 0,          -- سماح
  transfer_fee REAL NOT NULL DEFAULT 0,
  box_id INTEGER REFERENCES cash_boxes(id),
  cash_tx_id INTEGER,
  notes TEXT,
  user_id INTEGER
);
CREATE INDEX idx_spay_supplier ON supplier_payments(supplier_id);
CREATE TABLE supplier_payment_invoices (
  payment_id INTEGER NOT NULL REFERENCES supplier_payments(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id),
  applied_iqd INTEGER NOT NULL DEFAULT 0,
  applied_usd REAL NOT NULL DEFAULT 0
);
CREATE TABLE purchase_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'OPEN',             -- OPEN | ORDERED | CANCELLED
  invoice_id INTEGER,
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  closed_by INTEGER, closed_at TEXT
);
CREATE INDEX idx_preq_status ON purchase_requests(status, product_id);

-- قوالب شركات التوصيل (المحافظات والمناطق من ملف الشركة)
CREATE TABLE carrier_areas (
  carrier TEXT NOT NULL,
  province TEXT NOT NULL,
  area TEXT NOT NULL,
  PRIMARY KEY (carrier, province, area)
);

INSERT INTO settings (key, value) VALUES
 ('default_carrier', 'ALBARQ'), ('fee_prime', '5000'), ('fee_albarq', '4500'), ('fee_mosul', '0'), ('in_stock_prefix', 'MK'), ('staff_cancel_hours', '24'),
 ('return_fee_prime', '0'), ('return_fee_albarq', '0'), ('late_days', '7'),
 ('price_markup_pct', '7'), ('price_markup_base', '10000'),
 ('shortage_days', '30'), ('shortage_cover_days', '7'), ('allow_negative_stock', '1');
