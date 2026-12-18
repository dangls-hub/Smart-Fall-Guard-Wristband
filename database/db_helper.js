// [SP1-INF-02] Phụ trách: Trần Đình Nam
// Caller loads .env, creates one helper and closes it during application shutdown.
const path = require('node:path');
const { createRequire } = require('node:module');
// Dependencies belong to backend; this sibling directory has no package.json.
const backendRequire = createRequire(path.resolve(__dirname, '../backend/package.json'));
const { Pool } = backendRequire('pg');

function createDatabase(env = process.env, logger = console, {
    connectionTimeoutMillis = 5000,
    statementTimeoutMillis,
    queryTimeoutMillis,
} = {}) {
    for (const key of ['DB_HOST', 'DB_PORT', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD']) {
        if (typeof env[key] !== 'string' || !env[key].trim()) {
            throw new Error(`[DB] Missing required configuration: ${key}`);
        }
    }
    const port = Number(env.DB_PORT);
    if (!/^\d+$/.test(env.DB_PORT) || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('[DB] DB_PORT must be an integer from 1 to 65535');
    }
    const pool = new Pool({
        host: env.DB_HOST.trim(), port,
        database: env.POSTGRES_DB,
        user: env.POSTGRES_USER,
        password: env.POSTGRES_PASSWORD,
        // Baseline TIMESTAMP columns and API conversions use UTC. Apply on every
        // connection, including replacements, regardless of role/server defaults.
        options: '-c timezone=UTC',
        connectionTimeoutMillis,
        statement_timeout: statementTimeoutMillis,
        query_timeout: queryTimeoutMillis,
        idleTimeoutMillis: 10000,
        max: 10,
    });
    // Idle connections can fail outside a query; never log credentials or SQL.
    pool.on('error', () => logger.error('[DB] Idle connection failed; pool will replace it'));
    let closing;
    const transactions = new Set();
    return {
        async query(text, values) {
            if (closing) throw new Error('[DB] Database is closed');
            return pool.query(text, values);
        },
        transaction(callback) {
            if (closing) return Promise.reject(new Error('[DB] Database is closed'));
            if (typeof callback !== 'function') return Promise.reject(new TypeError('[DB] Transaction requires a callback'));
            const job = (async () => {
                const client = await pool.connect();
                let active = true;
                let discard = false;
                try {
                    await client.query('BEGIN');
                    const result = await callback({
                        async query(text, values) {
                            if (!active) throw new Error('[DB] Transaction has ended');
                            return client.query(text, values);
                        },
                    });
                    active = false;
                    const commit = await client.query('COMMIT');
                    // PostgreSQL answers ROLLBACK if a callback swallowed a SQL error.
                    if (commit.command !== 'COMMIT') throw new Error('[DB] Transaction was rolled back');
                    return result;
                } catch (error) {
                    active = false;
                    try {
                        await client.query('ROLLBACK');
                    } catch {
                        discard = true;
                    }
                    throw error;
                } finally {
                    active = false;
                    client.release(discard);
                }
            })().finally(() => transactions.delete(job));
            transactions.add(job);
            return job;
        },
        close() {
            // Accepted callbacks retain their pinned client, even if shutdown starts
            // between two queries or while a transaction is waiting for a connection.
            if (!closing) closing = Promise.allSettled([...transactions]).then(() => pool.end());
            return closing;
        },
    };
}

module.exports = { createDatabase };
