import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_SETTINGS } from './config.mjs';

const DAY = 86_400;

/**
 * The module's own SQLite file. Two kinds of tables, kept apart on purpose:
 *
 *  MARKET (purged after `ttlDays`, derived aggregates included): snapshot, market_row, day_import,
 *  item_cache, equity_point, source_run.
 *  Static game data (no purge): item, recipe, recipe_reagent.
 *  PERSONAL (never purged, the user's own journal): favorite, character*, ledger, session*, sim_position,
 *  capital_point, verification, settings.
 */
export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

    -- static game data
    CREATE TABLE IF NOT EXISTS item (
      item_id INTEGER PRIMARY KEY, name_en TEXT, name_ru TEXT, quality TEXT, cls TEXT, sub TEXT, ilvl INTEGER,
      vendor_sell INTEGER, vendor_buy INTEGER, icon_url TEXT, updated_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS recipe (
      rkey TEXT PRIMARY KEY, recipe_id INTEGER, spell INTEGER, name TEXT NOT NULL, profession TEXT NOT NULL,
      product INTEGER, qty INTEGER NOT NULL DEFAULT 1, skill INTEGER, yellow INTEGER, grey INTEGER, taught_by TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS recipe_by_profession ON recipe (profession);
    CREATE TABLE IF NOT EXISTS recipe_reagent (rkey TEXT NOT NULL, item_id INTEGER NOT NULL, qty INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS reagent_by_recipe ON recipe_reagent (rkey);

    -- market data: TTL
    CREATE TABLE IF NOT EXISTS snapshot (
      id INTEGER PRIMARY KEY, house INTEGER NOT NULL, source TEXT NOT NULL, snapshot_ts INTEGER NOT NULL,
      fetched_at INTEGER NOT NULL, listings INTEGER, units INTEGER, items INTEGER, UNIQUE (house, source, snapshot_ts)
    );
    CREATE TABLE IF NOT EXISTS market_row (
      snapshot_id INTEGER NOT NULL, item_id INTEGER NOT NULL, ask INTEGER, ask2 INTEGER, median INTEGER, listed INTEGER,
      listings INTEGER, depth5 INTEGER, sold_h INTEGER, vol24 INTEGER, sure24 INTEGER, added24 INTEGER, cancelled24 INTEGER,
      expired24 INTEGER, nc INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (snapshot_id, item_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS row_by_item ON market_row (item_id, snapshot_id);
    CREATE TABLE IF NOT EXISTS day_import (
      house INTEGER NOT NULL, item_id INTEGER NOT NULL, day INTEGER NOT NULL, minp INTEGER, mkt INTEGER, med INTEGER, qty INTEGER,
      fetched_at INTEGER NOT NULL, PRIMARY KEY (house, item_id, day)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS item_cache (
      house INTEGER NOT NULL, item_id INTEGER NOT NULL, snapshot_ts INTEGER NOT NULL, fetched_at INTEGER NOT NULL, json TEXT NOT NULL,
      PRIMARY KEY (house, item_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS equity_point (ts INTEGER PRIMARY KEY, cash INTEGER, inventory_market INTEGER, inventory_basis INTEGER);
    CREATE TABLE IF NOT EXISTS source_run (
      id INTEGER PRIMARY KEY, source TEXT NOT NULL, endpoint TEXT NOT NULL, started_at INTEGER NOT NULL, status TEXT NOT NULL,
      http_status INTEGER, bytes INTEGER, ms INTEGER, error TEXT
    );

    -- personal journal: never purged
    CREATE TABLE IF NOT EXISTS favorite (item_id INTEGER PRIMARY KEY, added_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS character (
      id INTEGER PRIMARY KEY CHECK (id = 1), level INTEGER, money_base INTEGER, money_base_ts INTEGER, updated_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS character_skill (profession TEXT PRIMARY KEY, skill INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS character_recipe (rkey TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, type TEXT NOT NULL, item_id INTEGER, qty INTEGER, total_copper INTEGER,
      fee_copper INTEGER, rkey TEXT, session_id INTEGER, basis_known INTEGER NOT NULL DEFAULT 1, note TEXT, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ledger_by_ts ON ledger (ts, id);
    CREATE TABLE IF NOT EXISTS session (
      id INTEGER PRIMARY KEY, profession TEXT NOT NULL, location TEXT NOT NULL, started_at INTEGER NOT NULL, duration_sec INTEGER NOT NULL,
      note TEXT, market_value INTEGER, valuation_snapshot_ts INTEGER, revenue_actual INTEGER, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_item (session_id INTEGER NOT NULL, item_id INTEGER NOT NULL, qty INTEGER NOT NULL, unit_value INTEGER);
    CREATE TABLE IF NOT EXISTS sim_position (
      id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, spec TEXT NOT NULL,
      entry_cost INTEGER NOT NULL, entry_snapshot_ts INTEGER, status TEXT NOT NULL DEFAULT 'open', closed_at INTEGER, exit_net INTEGER, note TEXT
    );
    CREATE TABLE IF NOT EXISTS capital_point (ts INTEGER NOT NULL, cash INTEGER NOT NULL, basis INTEGER NOT NULL, reason TEXT);
    CREATE TABLE IF NOT EXISTS verification (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, entries TEXT NOT NULL, result TEXT NOT NULL);
  `);
  db.prepare("INSERT OR IGNORE INTO character (id) VALUES (1)").run();

  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const tx = (fn) => {
    db.exec('BEGIN');
    try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  };

  const api = {
    db, run, all, get, tx,
    close: () => db.close(),

    // ---- settings
    settings() {
      const stored = Object.fromEntries(all('SELECT key, value FROM settings').map((row) => [row.key, JSON.parse(row.value)]));
      return { ...DEFAULT_SETTINGS, ...stored, sources: { ...DEFAULT_SETTINGS.sources, ...(stored.sources ?? {}) } };
    },
    saveSettings(patch) {
      const known = Object.keys(DEFAULT_SETTINGS);
      tx(() => { for (const [key, value] of Object.entries(patch)) if (known.includes(key)) run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value)); });
      return api.settings();
    },
    meta: (key) => get('SELECT value FROM meta WHERE key = ?', key)?.value,
    setMeta: (key, value) => run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value)),

    // ---- items and recipes (static game data)
    upsertItems(items, now) {
      tx(() => {
        const statement = db.prepare(`INSERT INTO item (item_id, name_en, quality, cls, sub, ilvl, vendor_sell, vendor_buy, icon_url, updated_at)
          VALUES (@id, @name, @quality, @cls, @sub, @ilvl, @sell, NULL, @icon, @now)
          ON CONFLICT(item_id) DO UPDATE SET name_en = COALESCE(excluded.name_en, item.name_en), quality = COALESCE(excluded.quality, item.quality),
            cls = COALESCE(excluded.cls, item.cls), sub = COALESCE(excluded.sub, item.sub), ilvl = COALESCE(excluded.ilvl, item.ilvl),
            vendor_sell = COALESCE(excluded.vendor_sell, item.vendor_sell),
            icon_url = COALESCE(excluded.icon_url, item.icon_url), updated_at = excluded.updated_at`);
        for (const item of items) statement.run({ id: item.id, name: item.name ?? null, quality: item.quality ?? null, cls: item.cls ?? null, sub: item.sub ?? null, ilvl: item.ilvl ?? null, sell: item.sell ?? null, icon: item.icon ?? null, now });
      });
    },
    /** Items a vendor really sells, with the vendor's price. The market feed's "buy" field is not that (it exists for items no vendor sells). */
    setVendorPrices(map) {
      tx(() => {
        run('UPDATE item SET vendor_buy = NULL');
        const update = db.prepare('UPDATE item SET vendor_buy = ? WHERE item_id = ?');
        const insert = db.prepare('INSERT OR IGNORE INTO item (item_id, vendor_buy, updated_at) VALUES (?, ?, 0)');
        for (const [id, price] of Object.entries(map)) { insert.run(Number(id), price); update.run(price, Number(id)); }
      });
    },
    replaceRecipes(recipes) {
      tx(() => {
        run('DELETE FROM recipe'); run('DELETE FROM recipe_reagent');
        const insert = db.prepare(`INSERT INTO recipe (rkey, recipe_id, spell, name, profession, product, qty, skill, yellow, grey, taught_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const reagent = db.prepare('INSERT INTO recipe_reagent (rkey, item_id, qty) VALUES (?, ?, ?)');
        for (const r of recipes) {
          insert.run(r.rkey, r.recipe ?? null, r.spell ?? null, r.name, r.profession, r.product ?? null, r.qty ?? 1, r.skill ?? null, r.yellow ?? null, r.grey ?? null, JSON.stringify(r.taught_by ?? []));
          for (const [itemId, qty] of r.reagents ?? []) reagent.run(r.rkey, itemId, qty);
        }
      });
    },
    recipes(profession) {
      const rows = profession ? all('SELECT * FROM recipe WHERE profession = ? ORDER BY COALESCE(skill, 0), name', profession) : all('SELECT * FROM recipe ORDER BY profession, COALESCE(skill, 0), name');
      const reagents = new Map();
      for (const r of all(profession ? 'SELECT rr.* FROM recipe_reagent rr JOIN recipe r ON r.rkey = rr.rkey WHERE r.profession = ?' : 'SELECT * FROM recipe_reagent', ...(profession ? [profession] : []))) {
        if (!reagents.has(r.rkey)) reagents.set(r.rkey, []);
        reagents.get(r.rkey).push([r.item_id, r.qty]);
      }
      return rows.map((r) => ({ rkey: r.rkey, recipe: r.recipe_id, spell: r.spell, name: r.name, profession: r.profession, product: r.product, qty: r.qty, skill: r.skill, yellow: r.yellow, grey: r.grey, taughtBy: JSON.parse(r.taught_by), reagents: reagents.get(r.rkey) ?? [] }));
    },
    items: (ids) => all(`SELECT * FROM item WHERE item_id IN (${ids.map(() => '?').join(',') || 'NULL'})`, ...ids),
    item: (id) => get('SELECT * FROM item WHERE item_id = ?', id),

    // ---- market snapshots (TTL)
    saveSnapshot({ house, source, snapshotTs, fetchedAt, listings, units, items, rows }) {
      return tx(() => {
        const existing = get('SELECT id FROM snapshot WHERE house = ? AND source = ? AND snapshot_ts = ?', house, source, snapshotTs);
        if (existing) return { id: existing.id, created: false };
        const id = Number(run('INSERT INTO snapshot (house, source, snapshot_ts, fetched_at, listings, units, items) VALUES (?, ?, ?, ?, ?, ?, ?)', house, source, snapshotTs, fetchedAt, listings ?? null, units ?? null, items ?? null).lastInsertRowid);
        const insert = db.prepare(`INSERT INTO market_row (snapshot_id, item_id, ask, ask2, median, listed, listings, depth5, sold_h, vol24, sure24, added24, cancelled24, expired24, nc)
          VALUES (@snapshot, @id, @ask, @ask2, @median, @listed, @listings, @depth5, @soldH, @vol24, @sure24, @added24, @cancelled24, @expired24, @nc)`);
        for (const row of rows) insert.run({ snapshot: id, id: row.id, ask: row.ask ?? null, ask2: row.ask2 ?? null, median: row.median ?? null, listed: row.listed ?? null, listings: row.listings ?? null, depth5: row.depth5 ?? null, soldH: row.soldH ?? null, vol24: row.vol24 ?? null, sure24: row.sure24 ?? null, added24: row.added24 ?? null, cancelled24: row.cancelled24 ?? null, expired24: row.expired24 ?? null, nc: row.nc ? 1 : 0 });
        return { id, created: true };
      });
    },
    latestSnapshot: (house, source = 'tkgg') => get('SELECT * FROM snapshot WHERE house = ? AND source = ? ORDER BY snapshot_ts DESC LIMIT 1', house, source),
    snapshotRows: (snapshotId) => all(`SELECT mr.*, i.name_en AS name, i.quality, i.cls, i.sub, i.ilvl, i.vendor_sell, i.vendor_buy, i.icon_url FROM market_row mr LEFT JOIN item i ON i.item_id = mr.item_id WHERE mr.snapshot_id = ?`, snapshotId),
    rowFor: (snapshotId, itemId) => get('SELECT * FROM market_row WHERE snapshot_id = ? AND item_id = ?', snapshotId, itemId),
    /** Our own hourly rows of one item since `sinceTs` (snapshot time), oldest first. */
    hourly(house, itemId, sinceTs) {
      return all(`SELECT s.snapshot_ts AS ts, mr.ask, mr.ask2, mr.median, mr.listed, mr.listings, mr.depth5, mr.sold_h AS soldH, mr.vol24, mr.sure24
        FROM market_row mr JOIN snapshot s ON s.id = mr.snapshot_id WHERE s.house = ? AND s.source = 'tkgg' AND mr.item_id = ? AND s.snapshot_ts >= ? ORDER BY s.snapshot_ts`, house, itemId, sinceTs);
    },
    /** Daily aggregates of every item, from our own hourly rows (day = UTC midnight, seconds). */
    dailyAll(house, sinceTs) {
      return all(`SELECT mr.item_id AS itemId, (s.snapshot_ts / ${DAY}) * ${DAY} AS day, MIN(mr.ask) AS minAsk, CAST(AVG(mr.median) AS INTEGER) AS med, CAST(AVG(mr.listed) AS INTEGER) AS qty, COUNT(*) AS hours
        FROM market_row mr JOIN snapshot s ON s.id = mr.snapshot_id WHERE s.house = ? AND s.source = 'tkgg' AND s.snapshot_ts >= ? AND mr.median IS NOT NULL GROUP BY mr.item_id, day`, house, sinceTs);
    },
    saveDayImport(house, rows, fetchedAt) {
      tx(() => {
        const insert = db.prepare('INSERT OR REPLACE INTO day_import (house, item_id, day, minp, mkt, med, qty, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        for (const r of rows) insert.run(house, r.itemId, r.day, r.minp ?? null, r.mkt ?? null, r.med ?? null, r.qty ?? null, fetchedAt);
      });
    },
    dayImports: (house, sinceDay) => all('SELECT item_id AS itemId, day, minp, mkt, med, qty FROM day_import WHERE house = ? AND day >= ?', house, sinceDay),
    saveItemCache: (house, itemId, snapshotTs, fetchedAt, json) => run('INSERT OR REPLACE INTO item_cache (house, item_id, snapshot_ts, fetched_at, json) VALUES (?, ?, ?, ?, ?)', house, itemId, snapshotTs, fetchedAt, json),
    itemCache: (house, itemId) => get('SELECT * FROM item_cache WHERE house = ? AND item_id = ?', house, itemId),
    cachedBookIds: (house, snapshotTs) => all('SELECT item_id AS itemId FROM item_cache WHERE house = ? AND snapshot_ts = ?', house, snapshotTs).map((r) => r.itemId),
    logRun(entry) {
      run('INSERT INTO source_run (source, endpoint, started_at, status, http_status, bytes, ms, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', entry.source, entry.endpoint, entry.startedAt, entry.status, entry.httpStatus ?? null, entry.bytes ?? null, entry.ms ?? null, entry.error ?? null);
    },
    recentRuns: (limit = 30) => all('SELECT * FROM source_run ORDER BY id DESC LIMIT ?', limit),
    saveEquityPoint: (point) => run('INSERT OR REPLACE INTO equity_point (ts, cash, inventory_market, inventory_basis) VALUES (?, ?, ?, ?)', point.ts, point.cash, point.inventoryMarket, point.inventoryBasis),
    equityPoints: (sinceTs) => all('SELECT * FROM equity_point WHERE ts >= ? ORDER BY ts', sinceTs),

    /**
     * Retention: every market table loses anything older than ttlDays (snapshot time / fetch time).
     * Static game data and the user's own journal are not touched. Returns what was removed.
     */
    purgeMarket(nowSec, ttlDays) {
      const cutoff = nowSec - ttlDays * DAY;
      return tx(() => {
        const rows = Number(run('DELETE FROM market_row WHERE snapshot_id IN (SELECT id FROM snapshot WHERE snapshot_ts < ?)', cutoff).changes);
        const snapshots = Number(run('DELETE FROM snapshot WHERE snapshot_ts < ?', cutoff).changes);
        const days = Number(run('DELETE FROM day_import WHERE day < ? OR fetched_at < ?', cutoff, cutoff).changes);
        const caches = Number(run('DELETE FROM item_cache WHERE fetched_at < ?', cutoff).changes);
        const equity = Number(run('DELETE FROM equity_point WHERE ts < ?', cutoff).changes);
        const runs = Number(run('DELETE FROM source_run WHERE started_at < ?', cutoff).changes);
        return { rows, snapshots, days, caches, equity, runs, cutoff };
      });
    },
    marketRowCount: () => get('SELECT COUNT(*) AS n FROM market_row').n,

    // ---- favorites
    favorites: () => all('SELECT item_id AS itemId FROM favorite ORDER BY added_at').map((r) => r.itemId),
    toggleFavorite(itemId, now) {
      if (get('SELECT 1 AS x FROM favorite WHERE item_id = ?', itemId)) { run('DELETE FROM favorite WHERE item_id = ?', itemId); return false; }
      run('INSERT INTO favorite (item_id, added_at) VALUES (?, ?)', itemId, now); return true;
    },

    // ---- character (nothing is invented: a missing value stays null)
    character() {
      const c = get('SELECT * FROM character WHERE id = 1');
      return {
        level: c.level, moneyBase: c.money_base, moneyBaseTs: c.money_base_ts, updatedAt: c.updated_at,
        skills: Object.fromEntries(all('SELECT profession, skill FROM character_skill').map((r) => [r.profession, r.skill])),
        knownRecipes: all('SELECT rkey FROM character_recipe').map((r) => r.rkey),
      };
    },
    saveCharacter({ level, skills, money }, now) {
      tx(() => {
        if (level !== undefined) run('UPDATE character SET level = ?, updated_at = ? WHERE id = 1', level, now);
        if (money !== undefined) run('UPDATE character SET money_base = ?, money_base_ts = ?, updated_at = ? WHERE id = 1', money, now, now);
        for (const [profession, skill] of Object.entries(skills ?? {})) {
          if (skill === null) run('DELETE FROM character_skill WHERE profession = ?', profession);
          else run('INSERT INTO character_skill (profession, skill) VALUES (?, ?) ON CONFLICT(profession) DO UPDATE SET skill = excluded.skill', profession, skill);
        }
      });
    },
    setKnownRecipe(rkey, known) {
      if (known) run('INSERT OR IGNORE INTO character_recipe (rkey) VALUES (?)', rkey);
      else run('DELETE FROM character_recipe WHERE rkey = ?', rkey);
    },
    recipeKeys: () => new Set(all('SELECT rkey FROM recipe').map((r) => r.rkey)),

    // ---- ledger
    ledger: () => all('SELECT * FROM ledger ORDER BY ts, id'),
    addLedger(entry, now) {
      return Number(run(`INSERT INTO ledger (ts, type, item_id, qty, total_copper, fee_copper, rkey, session_id, basis_known, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        entry.ts, entry.type, entry.itemId ?? null, entry.qty ?? null, entry.totalCopper ?? null, entry.feeCopper ?? null, entry.rkey ?? null, entry.sessionId ?? null, entry.basisKnown === false ? 0 : 1, entry.note ?? null, now).lastInsertRowid);
    },
    deleteLedger: (id) => Number(run('DELETE FROM ledger WHERE id = ?', id).changes),

    // ---- sessions
    addSession(session, items, now) {
      return tx(() => {
        const id = Number(run('INSERT INTO session (profession, location, started_at, duration_sec, note, market_value, valuation_snapshot_ts, revenue_actual, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          session.profession, session.location, session.startedAt, session.durationSec, session.note ?? null, session.marketValue ?? null, session.valuationSnapshotTs ?? null, session.revenueActual ?? null, now).lastInsertRowid);
        for (const it of items) run('INSERT INTO session_item (session_id, item_id, qty, unit_value) VALUES (?, ?, ?, ?)', id, it.itemId, it.qty, it.unitValue ?? null);
        return id;
      });
    },
    sessions(profession) {
      const rows = all(profession ? 'SELECT * FROM session WHERE profession = ? ORDER BY started_at DESC' : 'SELECT * FROM session ORDER BY started_at DESC', ...(profession ? [profession] : []));
      const items = all('SELECT * FROM session_item');
      return rows.map((s) => ({ id: s.id, profession: s.profession, location: s.location, startedAt: s.started_at, durationSec: s.duration_sec, note: s.note, marketValue: s.market_value, valuationSnapshotTs: s.valuation_snapshot_ts, revenueActual: s.revenue_actual,
        items: items.filter((i) => i.session_id === s.id).map((i) => ({ itemId: i.item_id, qty: i.qty, unitValue: i.unit_value })) }));
    },
    deleteSession: (id) => tx(() => { run('DELETE FROM session_item WHERE session_id = ?', id); return Number(run('DELETE FROM session WHERE id = ?', id).changes); }),

    // ---- simulations
    addSim(sim, now) {
      return Number(run('INSERT INTO sim_position (created_at, kind, title, spec, entry_cost, entry_snapshot_ts, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', now, sim.kind, sim.title, JSON.stringify(sim.spec), sim.entryCost, sim.entrySnapshotTs ?? null, 'open', sim.note ?? null).lastInsertRowid);
    },
    sims: () => all('SELECT * FROM sim_position ORDER BY id DESC').map((s) => ({ id: s.id, createdAt: s.created_at, kind: s.kind, title: s.title, spec: JSON.parse(s.spec), entryCost: s.entry_cost, entrySnapshotTs: s.entry_snapshot_ts, status: s.status, closedAt: s.closed_at, exitNet: s.exit_net, note: s.note })),
    closeSim: (id, exitNet, now) => Number(run("UPDATE sim_position SET status = 'closed', closed_at = ?, exit_net = ? WHERE id = ? AND status = 'open'", now, exitNet, id).changes),
    deleteSim: (id) => Number(run('DELETE FROM sim_position WHERE id = ?', id).changes),

    // ---- capital (personal)
    addCapitalPoint: (ts, cash, basis, reason) => run('INSERT INTO capital_point (ts, cash, basis, reason) VALUES (?, ?, ?, ?)', ts, cash, basis, reason ?? null),
    capitalPoints: () => all('SELECT * FROM capital_point ORDER BY ts'),

    // ---- manual price verification
    addVerification: (entries, result, now) => Number(run('INSERT INTO verification (created_at, entries, result) VALUES (?, ?, ?)', now, JSON.stringify(entries), JSON.stringify(result)).lastInsertRowid),
    verifications: () => all('SELECT * FROM verification ORDER BY id DESC LIMIT 10').map((v) => ({ id: v.id, createdAt: v.created_at, entries: JSON.parse(v.entries), result: JSON.parse(v.result) })),
  };
  return api;
}
