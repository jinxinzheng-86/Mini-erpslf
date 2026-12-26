import type { DatabaseSync } from 'node:sqlite'

export interface Migration {
  version: number
  name: string
  up: (db: DatabaseSync) => void
  /**
   * Set when the migration rebuilds a table other tables reference. The runner turns
   * foreign keys off around it and runs `PRAGMA foreign_key_check` afterwards.
   */
  disableForeignKeys?: boolean
}

/**
 * Migrations are append-only. Never edit a shipped one — add another.
 * `user_version` tracks which have run.
 */
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial',
    up: (db) => {
      db.exec(`
        CREATE TABLE suppliers (
          id              TEXT PRIMARY KEY,
          name            TEXT NOT NULL,
          contact         TEXT,
          phone           TEXT,
          email           TEXT,
          address         TEXT,
          lead_time_days  INTEGER,
          notes           TEXT,
          archived_at     INTEGER,
          created_at      INTEGER NOT NULL,
          updated_at      INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX idx_suppliers_name ON suppliers(lower(name));

        CREATE TABLE items (
          id                  TEXT PRIMARY KEY,
          code                TEXT NOT NULL,
          name                TEXT NOT NULL,
          unit                TEXT NOT NULL DEFAULT 'Nos.',
          type                TEXT NOT NULL CHECK (type IN ('RM','FG')),
          opening_stock       REAL NOT NULL DEFAULT 0,
          reorder_level       REAL NOT NULL DEFAULT 0,
          net_weight          REAL,
          gross_weight        REAL,
          packing_box_details TEXT,
          quantity_packed     REAL,
          location            TEXT,
          supplier_id         TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
          notes               TEXT,
          search_blob         TEXT NOT NULL DEFAULT '',
          archived_at         INTEGER,
          created_at          INTEGER NOT NULL,
          updated_at          INTEGER NOT NULL
        );
        -- Item codes are the join key the whole workbook relies on, so they are unique
        -- case-insensitively: "rm-01" and "RM-01" are the same part.
        CREATE UNIQUE INDEX idx_items_code ON items(lower(code));
        CREATE INDEX idx_items_type ON items(type);
        CREATE INDEX idx_items_supplier ON items(supplier_id);
        CREATE INDEX idx_items_archived ON items(archived_at);

        CREATE TABLE bom_lines (
          id            TEXT PRIMARY KEY,
          fg_item_id    TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          rm_item_id    TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          qty_per_unit  REAL NOT NULL CHECK (qty_per_unit > 0),
          scrap_percent REAL NOT NULL DEFAULT 0,
          notes         TEXT,
          created_at    INTEGER NOT NULL,
          updated_at    INTEGER NOT NULL
        );
        -- One line per parent/component pair: a component listed twice is a data entry
        -- slip, not two requirements.
        CREATE UNIQUE INDEX idx_bom_pair ON bom_lines(fg_item_id, rm_item_id);
        CREATE INDEX idx_bom_fg ON bom_lines(fg_item_id);
        CREATE INDEX idx_bom_rm ON bom_lines(rm_item_id);

        CREATE TABLE orders (
          id           TEXT PRIMARY KEY,
          order_no     TEXT NOT NULL,
          order_date   INTEGER NOT NULL,
          fg_item_id   TEXT NOT NULL REFERENCES items(id),
          qty_ordered  REAL NOT NULL CHECK (qty_ordered > 0),
          status       TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','planned','in_production','completed','cancelled')),
          customer     TEXT,
          due_date     INTEGER,
          notes        TEXT,
          created_at   INTEGER NOT NULL,
          updated_at   INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX idx_orders_no ON orders(lower(order_no));
        CREATE INDEX idx_orders_status ON orders(status);
        CREATE INDEX idx_orders_fg ON orders(fg_item_id);
        CREATE INDEX idx_orders_due ON orders(due_date);

        -- The ledger. Everything about stock is derived from this table plus each
        -- item's opening balance; nothing caches a quantity.
        CREATE TABLE stock_moves (
          id            TEXT PRIMARY KEY,
          moved_at      INTEGER NOT NULL,
          direction     TEXT NOT NULL CHECK (direction IN ('in','out')),
          item_id       TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          qty           REAL NOT NULL CHECK (qty > 0),
          reason        TEXT NOT NULL DEFAULT 'other',
          reference_no  TEXT,
          order_id      TEXT REFERENCES orders(id) ON DELETE SET NULL,
          remarks       TEXT,
          voided_at     INTEGER,
          voided_reason TEXT,
          created_at    INTEGER NOT NULL
        );
        -- The shape every stock query uses: live rows for one item.
        CREATE INDEX idx_moves_item_live ON stock_moves(item_id, voided_at, direction);
        CREATE INDEX idx_moves_when ON stock_moves(moved_at DESC);
        CREATE INDEX idx_moves_order ON stock_moves(order_id);
        CREATE INDEX idx_moves_reason ON stock_moves(reason);

        CREATE TABLE plans (
          id             TEXT PRIMARY KEY,
          order_id       TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          note           TEXT,
          total_shortage REAL NOT NULL DEFAULT 0,
          line_count     INTEGER NOT NULL DEFAULT 0,
          -- Only the live (non-superseded) plan commits stock, so re-planning an order
          -- cannot double-count its own requirement.
          superseded_at  INTEGER,
          created_at     INTEGER NOT NULL
        );
        CREATE INDEX idx_plans_order ON plans(order_id, superseded_at);

        CREATE TABLE plan_lines (
          id              TEXT PRIMARY KEY,
          plan_id         TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
          rm_item_id      TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          qty_required    REAL NOT NULL,
          stock_available REAL NOT NULL,
          shortage        REAL NOT NULL,
          already_issued  REAL NOT NULL DEFAULT 0,
          depth           INTEGER NOT NULL DEFAULT 1,
          supplier_id     TEXT REFERENCES suppliers(id) ON DELETE SET NULL
        );
        CREATE INDEX idx_plan_lines_plan ON plan_lines(plan_id);
        CREATE INDEX idx_plan_lines_item ON plan_lines(rm_item_id);

        CREATE TABLE settings (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `)

      // Stock per item, straight from the ledger. This is the whole replacement for the
      // workbook's Stock_Register sheet: 774 rows of full-column SUMIFS become one
      // indexed aggregate, and the item list can no longer drift out of sync.
      db.exec(`
        CREATE VIEW item_stock AS
        SELECT
          i.id                                     AS item_id,
          i.opening_stock                          AS opening_stock,
          COALESCE(m.total_in, 0)                  AS total_inward,
          COALESCE(m.total_out, 0)                 AS total_outward,
          i.opening_stock + COALESCE(m.total_in, 0) - COALESCE(m.total_out, 0) AS current_stock,
          m.last_moved_at                          AS last_moved_at
        FROM items i
        LEFT JOIN (
          SELECT
            item_id,
            SUM(CASE WHEN direction = 'in'  THEN qty ELSE 0 END) AS total_in,
            SUM(CASE WHEN direction = 'out' THEN qty ELSE 0 END) AS total_out,
            MAX(moved_at)                                        AS last_moved_at
          FROM stock_moves
          WHERE voided_at IS NULL
          GROUP BY item_id
        ) m ON m.item_id = i.id;
      `)

      // What live plans have promised but not yet issued, per item. This is the concept
      // the workbook had no room for, and the reason two orders could quietly allocate
      // the same raw material.
      db.exec(`
        CREATE VIEW item_committed AS
        SELECT
          pl.rm_item_id AS item_id,
          SUM(MAX(pl.qty_required - pl.already_issued, 0)) AS committed
        FROM plan_lines pl
        JOIN plans p  ON p.id = pl.plan_id AND p.superseded_at IS NULL
        JOIN orders o ON o.id = p.order_id
        WHERE o.status IN ('draft','planned','in_production')
        GROUP BY pl.rm_item_id;
      `)
    }
  }
]

migrations.push({
  version: 2,
  name: 'item-types-suppliers-photos-rack',
  // `items` carries a CHECK on `type` that has to widen, and SQLite cannot alter a
  // CHECK in place, so the table is rebuilt. Everything else that changes shape is
  // folded into the same rebuild rather than spread over several migrations.
  disableForeignKeys: true,
  up: (db) => {
    // The views read `items`, and `ALTER TABLE ... RENAME` refuses to run while a view
    // references a table that has been dropped. Drop them first, rebuild, put them back.
    db.exec('DROP VIEW IF EXISTS item_committed')
    db.exec('DROP VIEW IF EXISTS item_stock')

    // Park the one-supplier-per-item links before the old table goes, so they can be
    // replayed into item_suppliers once it exists.
    db.exec(`
      CREATE TEMP TABLE carried_suppliers AS
      SELECT id AS item_id, supplier_id, created_at, updated_at
        FROM items
       WHERE supplier_id IS NOT NULL;
    `)

    db.exec(`
      CREATE TABLE items_new (
        id                  TEXT PRIMARY KEY,
        code                TEXT NOT NULL,
        name                TEXT NOT NULL,
        unit                TEXT NOT NULL DEFAULT 'Nos.',
        -- Widened from RM/FG. WIP is a sub-assembly, BOUGHT_OUT is bought finished and
        -- resold, CONSUMABLE is used up without being part of a product, ASSET is
        -- tooling and equipment that is held rather than consumed.
        type                TEXT NOT NULL
                            CHECK (type IN ('RM','WIP','FG','BOUGHT_OUT','CONSUMABLE','ASSET')),
        opening_stock       REAL NOT NULL DEFAULT 0,
        reorder_level       REAL NOT NULL DEFAULT 0,
        net_weight          REAL,
        gross_weight        REAL,
        packing_box_details TEXT,
        quantity_packed     REAL,
        location            TEXT,
        -- Finer than location: the shelf or rack within it. Pick lists walk
        -- location first, then rack, so the route follows the building.
        rack                TEXT,
        notes               TEXT,
        search_blob         TEXT NOT NULL DEFAULT '',
        archived_at         INTEGER,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL
      );
    `)

    db.exec(`
      INSERT INTO items_new (
        id, code, name, unit, type, opening_stock, reorder_level, net_weight, gross_weight,
        packing_box_details, quantity_packed, location, rack, notes, search_blob,
        archived_at, created_at, updated_at
      )
      SELECT id, code, name, unit, type, opening_stock, reorder_level, net_weight, gross_weight,
             packing_box_details, quantity_packed, location, NULL, notes, search_blob,
             archived_at, created_at, updated_at
        FROM items;
    `)

    // `supplier_id` lived on the item, which allowed exactly one supplier per part.
    // It is replaced by item_suppliers below, so it does not survive the rebuild.
    db.exec('DROP TABLE items')
    db.exec('ALTER TABLE items_new RENAME TO items')

    db.exec(`
      CREATE UNIQUE INDEX idx_items_code ON items(lower(code));
      CREATE INDEX idx_items_type ON items(type);
      CREATE INDEX idx_items_archived ON items(archived_at);
      CREATE INDEX idx_items_location ON items(location, rack);
    `)

    /**
     * A part can be bought from several suppliers, so the link is its own row and
     * carries the facts that differ per vendor: their part number, their price, and
     * their lead time for this specific item.
     *
     * Exactly one link per item is `is_preferred`, which is the one purchasing groups a
     * shortage under — listing a shortage against every possible supplier would
     * multiply the quantity to buy.
     */
    db.exec(`
      CREATE TABLE item_suppliers (
        id             TEXT PRIMARY KEY,
        item_id        TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        supplier_id    TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        is_preferred   INTEGER NOT NULL DEFAULT 0,
        supplier_sku   TEXT,
        unit_price     REAL,
        lead_time_days INTEGER,
        notes          TEXT,
        created_at     INTEGER NOT NULL,
        updated_at     INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_item_suppliers_pair ON item_suppliers(item_id, supplier_id);
      CREATE INDEX idx_item_suppliers_item ON item_suppliers(item_id, is_preferred DESC);
      CREATE INDEX idx_item_suppliers_supplier ON item_suppliers(supplier_id);
    `)

    /**
     * Photos live in their own table so `SELECT i.*` can never accidentally drag
     * megabytes of image data into a list query. Two sizes are kept: a small thumbnail
     * cheap enough to show in a table, and one bounded full copy for the detail view.
     * Both are downscaled in the renderer before they ever reach here.
     */
    db.exec(`
      CREATE TABLE item_photos (
        item_id    TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
        mime       TEXT NOT NULL,
        thumb      BLOB NOT NULL,
        full       BLOB NOT NULL,
        width      INTEGER,
        height     INTEGER,
        bytes      INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)

    db.exec(`
      CREATE VIEW item_stock AS
      SELECT
        i.id                                     AS item_id,
        i.opening_stock                          AS opening_stock,
        COALESCE(m.total_in, 0)                  AS total_inward,
        COALESCE(m.total_out, 0)                 AS total_outward,
        i.opening_stock + COALESCE(m.total_in, 0) - COALESCE(m.total_out, 0) AS current_stock,
        m.last_moved_at                          AS last_moved_at
      FROM items i
      LEFT JOIN (
        SELECT
          item_id,
          SUM(CASE WHEN direction = 'in'  THEN qty ELSE 0 END) AS total_in,
          SUM(CASE WHEN direction = 'out' THEN qty ELSE 0 END) AS total_out,
          MAX(moved_at)                                        AS last_moved_at
        FROM stock_moves
        WHERE voided_at IS NULL
        GROUP BY item_id
      ) m ON m.item_id = i.id;
    `)

    db.exec(`
      CREATE VIEW item_committed AS
      SELECT
        pl.rm_item_id AS item_id,
        SUM(MAX(pl.qty_required - pl.already_issued, 0)) AS committed
      FROM plan_lines pl
      JOIN plans p  ON p.id = pl.plan_id AND p.superseded_at IS NULL
      JOIN orders o ON o.id = p.order_id
      WHERE o.status IN ('draft','planned','in_production')
      GROUP BY pl.rm_item_id;
    `)

    /** The single supplier each item used to point at becomes its preferred link. */
    db.exec(`
      INSERT INTO item_suppliers (id, item_id, supplier_id, is_preferred, created_at, updated_at)
      SELECT 'isup_' || lower(hex(randomblob(7))), c.item_id, c.supplier_id, 1, c.created_at, c.updated_at
        FROM carried_suppliers c
        JOIN items i     ON i.id = c.item_id
        JOIN suppliers s ON s.id = c.supplier_id;
    `)
    db.exec('DROP TABLE carried_suppliers')
  }
})

migrations.push({
  version: 3,
  name: 'packing-boxes',
  up: (db) => {
    /**
     * Packing box sizes, managed as a list rather than retyped per item.
     *
     * `packing_box_details` was free text, so the same carton arrived as
     * "Carton 300x200x150", "carton 300×200×150" and "300*200*150" — three strings the
     * database saw as three different boxes. As a list it is chosen once, named once,
     * and the dimensions are real numbers that carton counts and freight can use.
     *
     * A typed table rather than a generic key-value lookup: a box has dimensions and a
     * weight of its own, and those would be lost in a bag of strings.
     */
    db.exec(`
      CREATE TABLE packing_boxes (
        id           TEXT PRIMARY KEY,
        label        TEXT NOT NULL,
        length_mm    REAL,
        width_mm     REAL,
        height_mm    REAL,
        /** The empty box's own weight, which is part of what ships. */
        empty_weight REAL,
        notes        TEXT,
        sort_index   INTEGER NOT NULL DEFAULT 0,
        archived_at  INTEGER,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_packing_boxes_label ON packing_boxes(lower(label));
    `)

    db.exec('ALTER TABLE items ADD COLUMN packing_box_id TEXT REFERENCES packing_boxes(id) ON DELETE SET NULL')

    // Every distinct value anyone had already typed becomes a box, so nothing that was
    // recorded is lost when the field stops being free text.
    db.exec(`
      INSERT INTO packing_boxes (id, label, sort_index, created_at, updated_at)
      SELECT 'pbx_' || lower(hex(randomblob(7))),
             TRIM(packing_box_details),
             ROW_NUMBER() OVER (ORDER BY TRIM(packing_box_details)),
             strftime('%s','now') * 1000,
             strftime('%s','now') * 1000
        FROM (SELECT DISTINCT TRIM(packing_box_details) AS packing_box_details
                FROM items
               WHERE packing_box_details IS NOT NULL AND TRIM(packing_box_details) != '');
    `)

    db.exec(`
      UPDATE items
         SET packing_box_id = (
               SELECT b.id FROM packing_boxes b
                WHERE lower(b.label) = lower(TRIM(items.packing_box_details))
             )
       WHERE packing_box_details IS NOT NULL AND TRIM(packing_box_details) != '';
    `)

    db.exec('ALTER TABLE items DROP COLUMN packing_box_details')
    db.exec('CREATE INDEX idx_items_packing_box ON items(packing_box_id)')
  }
})

// Cost amounts are stored in minor currency units. Existing ledger rows remain unknown.
migrations.push({
  version: 4,
  name: 'inventory-cost-foundation',
  up: (db) => {
    db.exec(`
      ALTER TABLE stock_moves ADD COLUMN unit_cost_micros INTEGER CHECK (unit_cost_micros IS NULL OR (typeof(unit_cost_micros) = 'integer' AND unit_cost_micros BETWEEN 0 AND 9007199254740991));
      ALTER TABLE stock_moves ADD COLUMN amount_minor INTEGER CHECK (amount_minor IS NULL OR (typeof(amount_minor) = 'integer' AND amount_minor BETWEEN 0 AND 9007199254740991));
      ALTER TABLE stock_moves ADD COLUMN cost_status TEXT NOT NULL DEFAULT 'unknown'
        CHECK (cost_status IN ('unknown','known'));
      ALTER TABLE stock_moves ADD COLUMN reversal_of_id TEXT REFERENCES stock_moves(id);
      CREATE INDEX idx_moves_reversal ON stock_moves(reversal_of_id);
      CREATE TABLE item_cost_balances (
        item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
        quantity_scaled INTEGER,
        value_minor INTEGER,
        cost_status TEXT NOT NULL CHECK (cost_status IN ('pending','ready')),
        updated_at INTEGER NOT NULL,
        CHECK ((cost_status = 'pending' AND quantity_scaled IS NULL AND value_minor IS NULL)
          OR (cost_status = 'ready' AND quantity_scaled >= 0 AND value_minor >= 0
              AND quantity_scaled IS NOT NULL AND value_minor IS NOT NULL
              AND typeof(quantity_scaled) = 'integer' AND typeof(value_minor) = 'integer'
              AND quantity_scaled <= 9007199254740991 AND value_minor <= 9007199254740991
              AND (quantity_scaled > 0 OR value_minor = 0)))
      );
      CREATE TABLE cost_initializations (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
        quantity_scaled INTEGER NOT NULL CHECK (typeof(quantity_scaled) = 'integer' AND quantity_scaled BETWEEN 0 AND 9007199254740991),
        value_minor INTEGER NOT NULL CHECK (typeof(value_minor) = 'integer' AND value_minor BETWEEN 0 AND 9007199254740991),
        basis TEXT NOT NULL CHECK (length(trim(basis)) > 0),
        confirmed_at INTEGER NOT NULL,
        CHECK (quantity_scaled > 0 OR value_minor = 0)
      );
      CREATE INDEX idx_cost_init_item ON cost_initializations(item_id, confirmed_at);
      CREATE TRIGGER cost_init_no_update BEFORE UPDATE ON cost_initializations
        BEGIN SELECT RAISE(ABORT, 'Cost initialization is immutable'); END;
      CREATE TRIGGER cost_init_no_delete BEFORE DELETE ON cost_initializations
        BEGIN SELECT RAISE(ABORT, 'Cost initialization is immutable'); END;
      INSERT INTO item_cost_balances (item_id, quantity_scaled, value_minor, cost_status, updated_at)
        SELECT item_id, CASE WHEN current_stock = 0 THEN 0 END,
          CASE WHEN current_stock = 0 THEN 0 END,
          CASE WHEN current_stock = 0 THEN 'ready' ELSE 'pending' END,
          CAST(strftime('%s','now') AS INTEGER) * 1000 FROM item_stock;
      CREATE TRIGGER cost_item_insert AFTER INSERT ON items BEGIN
        INSERT INTO item_cost_balances VALUES (NEW.id,
          CASE WHEN NEW.opening_stock = 0 THEN 0 END, CASE WHEN NEW.opening_stock = 0 THEN 0 END,
          CASE WHEN NEW.opening_stock = 0 THEN 'ready' ELSE 'pending' END, NEW.updated_at);
      END;
      CREATE TRIGGER cost_opening_changed AFTER UPDATE OF opening_stock ON items
        WHEN OLD.opening_stock != NEW.opening_stock BEGIN
        UPDATE item_cost_balances SET quantity_scaled = NULL, value_minor = NULL,
          cost_status = 'pending', updated_at = NEW.updated_at WHERE item_id = NEW.id;
      END;
      CREATE TRIGGER cost_move_insert AFTER INSERT ON stock_moves BEGIN
        UPDATE item_cost_balances SET quantity_scaled = NULL, value_minor = NULL,
          cost_status = 'pending', updated_at = NEW.created_at WHERE item_id = NEW.item_id;
      END;
      CREATE TRIGGER cost_move_update AFTER UPDATE ON stock_moves BEGIN
        UPDATE item_cost_balances SET quantity_scaled = NULL, value_minor = NULL,
          cost_status = 'pending', updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000
          WHERE item_id IN (OLD.item_id, NEW.item_id);
      END;
      CREATE TRIGGER cost_move_delete AFTER DELETE ON stock_moves BEGIN
        UPDATE item_cost_balances SET quantity_scaled = NULL, value_minor = NULL,
          cost_status = 'pending', updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000
          WHERE item_id = OLD.item_id;
      END;
    `)
  }
})

migrations.push({
  version: 5,
  name: 'purchase-receipts',
  up: (db) => {
    db.exec(`
      CREATE TABLE purchase_receipts (
        id TEXT PRIMARY KEY,
        document_no TEXT NOT NULL UNIQUE,
        business_date INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('draft','confirmed')),
        remarks TEXT,
        created_at INTEGER NOT NULL,
        confirmed_at INTEGER
      );
      CREATE TABLE purchase_receipt_lines (
        id TEXT PRIMARY KEY,
        receipt_id TEXT NOT NULL REFERENCES purchase_receipts(id) ON DELETE RESTRICT,
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
        quantity_scaled INTEGER NOT NULL CHECK (typeof(quantity_scaled) = 'integer' AND quantity_scaled BETWEEN 1 AND 9007199254740991),
        unit_cost_micros INTEGER NOT NULL CHECK (typeof(unit_cost_micros) = 'integer' AND unit_cost_micros BETWEEN 0 AND 9007199254740991),
        amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer' AND amount_minor BETWEEN 0 AND 9007199254740991),
        move_id TEXT UNIQUE REFERENCES stock_moves(id) ON DELETE RESTRICT,
        before_quantity_scaled INTEGER,
        before_value_minor INTEGER,
        after_quantity_scaled INTEGER,
        after_value_minor INTEGER,
        after_average_micros INTEGER,
        UNIQUE(receipt_id, item_id)
      );
      CREATE INDEX idx_purchase_lines_receipt ON purchase_receipt_lines(receipt_id);
      CREATE TRIGGER confirmed_receipt_immutable BEFORE UPDATE ON purchase_receipts
        WHEN OLD.status = 'confirmed' BEGIN SELECT RAISE(ABORT, 'Confirmed receipt is immutable'); END;
      CREATE TRIGGER confirmed_receipt_no_delete BEFORE DELETE ON purchase_receipts
        WHEN OLD.status = 'confirmed' BEGIN SELECT RAISE(ABORT, 'Confirmed receipt is immutable'); END;
      CREATE TRIGGER confirmed_line_no_update BEFORE UPDATE ON purchase_receipt_lines
        WHEN (SELECT status FROM purchase_receipts WHERE id = OLD.receipt_id) = 'confirmed'
          OR (SELECT status FROM purchase_receipts WHERE id = NEW.receipt_id) = 'confirmed'
        BEGIN SELECT RAISE(ABORT, 'Confirmed receipt line is immutable'); END;
      CREATE TRIGGER confirmed_line_no_delete BEFORE DELETE ON purchase_receipt_lines
        WHEN (SELECT status FROM purchase_receipts WHERE id = OLD.receipt_id) = 'confirmed'
        BEGIN SELECT RAISE(ABORT, 'Confirmed receipt line is immutable'); END;
      CREATE TRIGGER confirmed_line_no_insert BEFORE INSERT ON purchase_receipt_lines
        WHEN (SELECT status FROM purchase_receipts WHERE id = NEW.receipt_id) = 'confirmed'
        BEGIN SELECT RAISE(ABORT, 'Confirmed receipt line is immutable'); END;
      CREATE TRIGGER costed_purchase_move_no_update BEFORE UPDATE ON stock_moves
        WHEN OLD.cost_status = 'known' AND OLD.reason = 'purchase'
        BEGIN SELECT RAISE(ABORT, 'Confirmed purchase requires reversal'); END;
      CREATE TRIGGER costed_purchase_move_no_delete BEFORE DELETE ON stock_moves
        WHEN OLD.cost_status = 'known' AND OLD.reason = 'purchase'
        BEGIN SELECT RAISE(ABORT, 'Confirmed purchase requires reversal'); END;
    `)
  }
})

migrations.push({
  version: 6,
  name: 'ordinary-issues-and-cost-reversals',
  up: (db) => {
    db.exec(`
      CREATE TABLE issue_documents (
        id TEXT PRIMARY KEY, document_no TEXT NOT NULL UNIQUE, business_date INTEGER NOT NULL,
        reason TEXT NOT NULL CHECK (reason IN ('sale','issue','other','adjustment','return')),
        status TEXT NOT NULL CHECK (status IN ('draft','confirmed')), remarks TEXT,
        created_at INTEGER NOT NULL, confirmed_at INTEGER
      );
      CREATE TABLE issue_document_lines (
        id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES issue_documents(id),
        item_id TEXT NOT NULL REFERENCES items(id),
        quantity_scaled INTEGER NOT NULL CHECK (typeof(quantity_scaled) = 'integer' AND quantity_scaled BETWEEN 1 AND 9007199254740991),
        move_id TEXT UNIQUE REFERENCES stock_moves(id),
        amount_minor INTEGER, unit_cost_micros INTEGER,
        before_quantity_scaled INTEGER, before_value_minor INTEGER,
        after_quantity_scaled INTEGER, after_value_minor INTEGER, after_average_micros INTEGER,
        UNIQUE(document_id, item_id)
      );
      CREATE TABLE inventory_reversals (
        id TEXT PRIMARY KEY, original_move_id TEXT NOT NULL UNIQUE REFERENCES stock_moves(id),
        reversal_move_id TEXT NOT NULL UNIQUE REFERENCES stock_moves(id),
        reason TEXT NOT NULL CHECK (length(trim(reason)) > 0), confirmed_at INTEGER NOT NULL,
        before_quantity_scaled INTEGER NOT NULL, before_value_minor INTEGER NOT NULL,
        after_quantity_scaled INTEGER NOT NULL, after_value_minor INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_move_single_reversal ON stock_moves(reversal_of_id) WHERE reversal_of_id IS NOT NULL;
      CREATE TRIGGER confirmed_issue_no_update BEFORE UPDATE ON issue_documents
        WHEN OLD.status = 'confirmed' BEGIN SELECT RAISE(ABORT, 'Confirmed issue is immutable'); END;
      CREATE TRIGGER confirmed_issue_no_delete BEFORE DELETE ON issue_documents
        WHEN OLD.status = 'confirmed' BEGIN SELECT RAISE(ABORT, 'Confirmed issue is immutable'); END;
      CREATE TRIGGER confirmed_issue_line_no_update BEFORE UPDATE ON issue_document_lines
        WHEN (SELECT status FROM issue_documents WHERE id = OLD.document_id) = 'confirmed'
          OR (SELECT status FROM issue_documents WHERE id = NEW.document_id) = 'confirmed'
        BEGIN SELECT RAISE(ABORT, 'Confirmed issue line is immutable'); END;
      CREATE TRIGGER confirmed_issue_line_no_delete BEFORE DELETE ON issue_document_lines
        WHEN (SELECT status FROM issue_documents WHERE id = OLD.document_id) = 'confirmed'
        BEGIN SELECT RAISE(ABORT, 'Confirmed issue line is immutable'); END;
      CREATE TRIGGER confirmed_issue_line_no_insert BEFORE INSERT ON issue_document_lines
        WHEN (SELECT status FROM issue_documents WHERE id = NEW.document_id) = 'confirmed'
        BEGIN SELECT RAISE(ABORT, 'Confirmed issue line is immutable'); END;
      CREATE TRIGGER costed_issue_no_update BEFORE UPDATE ON stock_moves
        WHEN OLD.cost_status = 'known' BEGIN SELECT RAISE(ABORT, 'Confirmed cost movement requires reversal'); END;
      CREATE TRIGGER costed_issue_no_delete BEFORE DELETE ON stock_moves
        WHEN OLD.cost_status = 'known' BEGIN SELECT RAISE(ABORT, 'Confirmed cost movement requires reversal'); END;
      CREATE TRIGGER reversal_no_update BEFORE UPDATE ON inventory_reversals
        BEGIN SELECT RAISE(ABORT, 'Reversal is immutable'); END;
      CREATE TRIGGER reversal_no_delete BEFORE DELETE ON inventory_reversals
        BEGIN SELECT RAISE(ABORT, 'Reversal is immutable'); END;
    `)
  }
})

migrations.push({
  version: 7,
  name: 'stock-initialization-batches',
  up: (db) => {
    db.exec(`
      CREATE TABLE stock_initialization_batches (
        id TEXT PRIMARY KEY, source_name TEXT NOT NULL, source_sha256 TEXT NOT NULL UNIQUE,
        count_date TEXT NOT NULL, confirmed_at INTEGER NOT NULL, item_count INTEGER NOT NULL,
        quantity_scaled INTEGER NOT NULL, value_minor INTEGER NOT NULL, pending_count INTEGER NOT NULL
      );
      CREATE TABLE stock_initialization_lines (
        batch_id TEXT NOT NULL REFERENCES stock_initialization_batches(id),
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
        item_code TEXT NOT NULL, item_name TEXT NOT NULL, source_row INTEGER NOT NULL,
        source_category TEXT NOT NULL, specification TEXT NOT NULL,
        counted_scaled INTEGER NOT NULL, adjustment_scaled INTEGER NOT NULL, final_scaled INTEGER NOT NULL,
        value_minor INTEGER, basis TEXT NOT NULL,
        PRIMARY KEY(batch_id, item_id)
      );
      CREATE TRIGGER stock_init_batch_no_update BEFORE UPDATE ON stock_initialization_batches
        BEGIN SELECT RAISE(ABORT, 'Initialization batch is immutable'); END;
      CREATE TRIGGER stock_init_batch_no_delete BEFORE DELETE ON stock_initialization_batches
        BEGIN SELECT RAISE(ABORT, 'Initialization batch is immutable'); END;
      CREATE TRIGGER stock_init_line_no_update BEFORE UPDATE ON stock_initialization_lines
        BEGIN SELECT RAISE(ABORT, 'Initialization line is immutable'); END;
      CREATE TRIGGER stock_init_line_no_delete BEFORE DELETE ON stock_initialization_lines
        BEGIN SELECT RAISE(ABORT, 'Initialization line is immutable'); END;
    `)
  }
})

migrations.push({
  version: 8,
  name: 'inventory-catalog-visibility',
  up: (db) => {
    db.exec(`
      ALTER TABLE items ADD COLUMN specification TEXT;
      ALTER TABLE items ADD COLUMN source_category TEXT;
      ALTER TABLE items ADD COLUMN category_pending INTEGER NOT NULL DEFAULT 0 CHECK (category_pending IN (0,1));
      ALTER TABLE items ADD COLUMN unit_pending INTEGER NOT NULL DEFAULT 0 CHECK (unit_pending IN (0,1));
      UPDATE items SET specification=(SELECT l.specification FROM stock_initialization_lines l WHERE l.item_id=items.id),
        source_category=(SELECT l.source_category FROM stock_initialization_lines l WHERE l.item_id=items.id)
        WHERE EXISTS (SELECT 1 FROM stock_initialization_lines l WHERE l.item_id=items.id);
      UPDATE items SET search_blob=search_blob || ' ' || COALESCE(specification,'') || ' ' || COALESCE(source_category,'')
        WHERE specification IS NOT NULL OR source_category IS NOT NULL;
    `)
  }
})

migrations.push({
  version: 9,
  name: 'performance-stock-lookup-and-indexes',
  up: (db) => {
    // 原视图每次都把全部流水聚合后才关联到单个物料。改为按物料下推的标量子查询，
    // 列名和结果保持不变，让库存单查、分页列表只读取相关流水。
    db.exec(`
      DROP VIEW item_stock;
      CREATE VIEW item_stock AS
      SELECT
        i.id AS item_id,
        i.opening_stock AS opening_stock,
        COALESCE((SELECT SUM(CASE WHEN m.direction = 'in' THEN m.qty ELSE 0 END)
                  FROM stock_moves m WHERE m.item_id = i.id AND m.voided_at IS NULL), 0) AS total_inward,
        COALESCE((SELECT SUM(CASE WHEN m.direction = 'out' THEN m.qty ELSE 0 END)
                  FROM stock_moves m WHERE m.item_id = i.id AND m.voided_at IS NULL), 0) AS total_outward,
        i.opening_stock
          + COALESCE((SELECT SUM(CASE WHEN m.direction = 'in' THEN m.qty ELSE 0 END)
                      FROM stock_moves m WHERE m.item_id = i.id AND m.voided_at IS NULL), 0)
          - COALESCE((SELECT SUM(CASE WHEN m.direction = 'out' THEN m.qty ELSE 0 END)
                      FROM stock_moves m WHERE m.item_id = i.id AND m.voided_at IS NULL), 0) AS current_stock,
        (SELECT MAX(m.moved_at) FROM stock_moves m WHERE m.item_id = i.id AND m.voided_at IS NULL) AS last_moved_at
      FROM items i;

      CREATE INDEX IF NOT EXISTS idx_moves_item_stock
        ON stock_moves(item_id, voided_at, direction, qty, moved_at);
      CREATE INDEX IF NOT EXISTS idx_moves_live_order
        ON stock_moves(moved_at DESC, created_at DESC) WHERE voided_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_moves_item_history
        ON stock_moves(item_id, moved_at DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_purchase_docs_date
        ON purchase_receipts(business_date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issue_docs_date
        ON issue_documents(business_date DESC, created_at DESC);
    `)
  }
})

migrations.push({
  version: 10,
  name: 'item-excel-import-batches',
  up: (db) => {
    db.exec(`
      CREATE TABLE item_import_batches (
        id TEXT PRIMARY KEY,
        source_name TEXT NOT NULL,
        source_sha256 TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('create_only','upsert')),
        imported_at INTEGER NOT NULL,
        total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
        new_count INTEGER NOT NULL CHECK (new_count >= 0),
        update_count INTEGER NOT NULL CHECK (update_count >= 0),
        unchanged_count INTEGER NOT NULL CHECK (unchanged_count >= 0),
        skipped_existing_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_existing_count >= 0),
        error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
        backup_path TEXT NOT NULL,
        CHECK (skipped_existing_count <= unchanged_count),
        CHECK (new_count + update_count + unchanged_count + error_count = total_rows)
      );
      CREATE INDEX idx_item_import_batches_time ON item_import_batches(imported_at DESC);
      CREATE TRIGGER item_import_batch_no_update BEFORE UPDATE ON item_import_batches
        BEGIN SELECT RAISE(ABORT, 'Item import batch is immutable'); END;
      CREATE TRIGGER item_import_batch_no_delete BEFORE DELETE ON item_import_batches
        BEGIN SELECT RAISE(ABORT, 'Item import batch is immutable'); END;
    `)
  }
})

export const LATEST_VERSION = migrations[migrations.length - 1]!.version
