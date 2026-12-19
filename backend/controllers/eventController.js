// [SP1-BE-02 & SP2-BE-02] Phụ trách: Nguyễn Hữu Chính
// Controller truy xuất nhật ký té ngã và đánh dấu đã xử lý an toàn (resolve)
const { sendError, withDatabase } = require('./httpErrors');

// "Trong ngày" follows the users' local calendar day, not the UTC day.
const DAY_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_SERIAL = 2147483647;

// fall_events.created_at is TIMESTAMP without time zone holding UTC, like devices.last_seen.
// The local day [00:00, next 00:00) in DAY_TIME_ZONE is converted to UTC bounds so the
// column is compared directly and can use an index on created_at if one is added later.
// Shared with the Socket.io payload (services/alertIngest.js) so both channels have one shape.
// Ingest columns come from database/migrations/001_fall_events_ingest.sql.
const EVENT_COLUMNS = `id, device_id, event_id, source, boot_id, uptime_ms::float8 AS uptime_ms,
           svm_peak, pitch_angle, is_resolved, is_synced,
           occurred_at AT TIME ZONE 'UTC' AS occurred_at,
           received_at AT TIME ZONE 'UTC' AS received_at,
           created_at AT TIME ZONE 'UTC' AS created_at`;

const EVENTS_OF_DAY = `
    SELECT ${EVENT_COLUMNS}
    FROM fall_events
    WHERE created_at >= ($1::date::timestamp AT TIME ZONE $2) AT TIME ZONE 'UTC'
      AND created_at < (($1::date + 1)::timestamp AT TIME ZONE $2) AT TIME ZONE 'UTC'
    ORDER BY fall_events.created_at DESC, id DESC
`;

// Idempotent: only the first call changes the row; the event itself is never deleted.
const RESOLVE_EVENT = `
    UPDATE fall_events SET is_resolved = TRUE
    WHERE id = $1 AND is_resolved IS NOT TRUE
    RETURNING ${EVENT_COLUMNS}
`;

const FIND_EVENT = `SELECT ${EVENT_COLUMNS} FROM fall_events WHERE id = $1`;

// Shared by REST and the Telegram buttons (services/webhookAlert.js).
// Returns { event, alreadyResolved } or undefined when the event does not exist.
async function resolveFallEvent(db, id) {
    const updated = await db.query(RESOLVE_EVENT, [id]);
    if (updated.rows.length === 1) return { event: updated.rows[0], alreadyResolved: false };
    const existing = await db.query(FIND_EVENT, [id]);
    if (existing.rows.length === 0) return undefined;
    return { event: existing.rows[0], alreadyResolved: true };
}

const dayFormat = new Intl.DateTimeFormat('en-CA', {
    timeZone: DAY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

function localDate(now) {
    return dayFormat.format(now); // en-CA formats as YYYY-MM-DD.
}

function isCalendarDate(value) {
    const match = typeof value === 'string' && DATE.exec(value);
    if (!match) return false;
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return year >= 1 && date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseEventId(value) {
    if (!/^[1-9]\d{0,9}$/.test(value)) return undefined;
    const id = Number(value);
    return id <= MAX_SERIAL ? id : undefined;
}

function createEventController({ db, logger = console, now = () => new Date() } = {}) {
    const listEvents = withDatabase(db, logger, 'GET /api/events', async (req, res) => {
        const requested = req.query.date;
        if (requested !== undefined && !isCalendarDate(requested)) {
            return sendError(res, 400, 'INVALID_DATE', 'date phải là ngày hợp lệ dạng YYYY-MM-DD.');
        }
        const date = requested ?? localDate(now());
        const { rows } = await db.query(EVENTS_OF_DAY, [date, DAY_TIME_ZONE]);
        return res.json({ data: rows, meta: { date, time_zone: DAY_TIME_ZONE } });
    });

    const resolveEvent = withDatabase(db, logger, 'POST /api/events/:id/resolve', async (req, res) => {
        const id = parseEventId(req.params.id);
        if (id === undefined) {
            return sendError(res, 400, 'INVALID_EVENT_ID', 'id sự kiện phải là số nguyên dương.');
        }
        const result = await resolveFallEvent(db, id);
        if (!result) {
            return sendError(res, 404, 'EVENT_NOT_FOUND', 'Không tìm thấy sự kiện.');
        }
        return res.json({ data: result.event, meta: { already_resolved: result.alreadyResolved } });
    });

    return { listEvents, resolveEvent };
}

module.exports = { createEventController, resolveFallEvent, EVENT_COLUMNS, DAY_TIME_ZONE, isCalendarDate, parseEventId, localDate };
