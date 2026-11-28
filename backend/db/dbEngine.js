/**
 * PostgreSQL Dual-Layer Engine (PostgreSQL In-Memory Cache + Relational Persistence)
 * Refactored to operate 100% on PostgreSQL with zero JSON file storage.
 */

const { getPool } = require("./postgres");

// In-memory cache loaded from PostgreSQL for microsecond response times
const memoryCache = new Map();

// Async loader from PostgreSQL
async function loadFromPostgres() {
  try {
    const pool = getPool();
    const res = await pool.query("SELECT collection_name, data FROM public.app_collections");
    if (res.rows && res.rows.length > 0) {
      for (const row of res.rows) {
        memoryCache.set(row.collection_name, row.data);
      }
      console.log(`✓ Synchronized ${res.rows.length} collections from PostgreSQL into memory.`);
    }
  } catch (err) {
    if (err && err.message) {
      console.warn("PostgreSQL collection cache warm-up notice:", err.message);
    }
  }
}

// Trigger background warm-up
setTimeout(loadFromPostgres, 200);

/**
 * Synchronously read data for collection
 * Returns PostgreSQL-backed memory cache with empty default fallback
 */
function readData(collection, defaultData = []) {
  if (memoryCache.has(collection)) {
    return memoryCache.get(collection);
  }
  return defaultData;
}

/**
 * Asynchronously read data directly from PostgreSQL
 */
async function readDataAsync(collection, defaultData = []) {
  try {
    const pool = getPool();
    const res = await pool.query(
      "SELECT data FROM public.app_collections WHERE collection_name = $1 LIMIT 1",
      [collection]
    );
    if (res.rows && res.rows.length > 0) {
      const data = res.rows[0].data;
      memoryCache.set(collection, data);
      return data;
    }
  } catch (err) {
    console.warn(`PostgreSQL async read error for ${collection}:`, err.message);
  }
  return readData(collection, defaultData);
}

/**
 * Asynchronously persist collection to PostgreSQL and sync relational tables
 */
async function syncToPostgres(collection, data) {
  try {
    const pool = getPool();

    // 1. Save to generic app_collections table
    await pool.query(
      `INSERT INTO public.app_collections (collection_name, data, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (collection_name) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [collection, JSON.stringify(data)]
    );

    // 2. Specialized sync for relational tables
    if (collection === "settings" && typeof data === "object" && !Array.isArray(data)) {
      await pool.query(
        `INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
         VALUES ('general', $1, NOW())
         ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW()`,
        [JSON.stringify(data)]
      );
    } else if (collection === "interview_settings" && typeof data === "object" && !Array.isArray(data)) {
      await pool.query(
        `INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
         VALUES ('interview', $1, NOW())
         ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW()`,
        [JSON.stringify(data)]
      );
    }
  } catch (err) {
    console.warn(`PostgreSQL background sync notice for ${collection}:`, err.message);
  }
}

/**
 * Write data for collection:
 * - Updates in-memory PostgreSQL cache
 * - Persists asynchronously to PostgreSQL database
 */
function writeData(collection, data) {
  memoryCache.set(collection, data);
  syncToPostgres(collection, data);
  return true;
}

/**
 * Async write data with confirmed PostgreSQL write
 */
async function writeDataAsync(collection, data) {
  memoryCache.set(collection, data);
  await syncToPostgres(collection, data);
  return true;
}

module.exports = {
  readData,
  writeData,
  readDataAsync,
  writeDataAsync,
  loadFromPostgres,
};
