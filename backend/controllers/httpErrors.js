// [SP2-BE-02] Phụ trách: Nguyễn Hữu Chính
// JSON error envelope and database failure mapping shared by REST controllers.

function sendError(res, status, code, message) {
    return res.status(status).json({ error: { code, message } });
}

// Connection, authentication, availability and timeout failures: the client may retry later.
const UNAVAILABLE_CODES = new Set([
    'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'EAI_AGAIN',
    '28000', '28P01', '3D000', '53300', '57014', '57P01', '57P02', '57P03',
]);

function isDatabaseUnavailable(error) {
    const code = typeof error?.code === 'string' ? error.code : '';
    if (UNAVAILABLE_CODES.has(code) || code.startsWith('08')) return true;
    const message = typeof error?.message === 'string' ? error.message : '';
    return /timeout|Connection terminated|Database is closed/i.test(message);
}

// Wraps an async handler for Express 4. Logs a fixed message: never SQL, values or credentials.
function withDatabase(db, logger, label, handler) {
    return async (req, res) => {
        if (!db) {
            return sendError(res, 503, 'DATABASE_NOT_CONFIGURED',
                'Backend chưa được cấu hình kết nối cơ sở dữ liệu.');
        }
        try {
            await handler(req, res);
        } catch (error) {
            if (res.headersSent) return;
            if (isDatabaseUnavailable(error)) {
                logger.error(`[API] ${label}: database unavailable`);
                return sendError(res, 503, 'DATABASE_UNAVAILABLE',
                    'Không truy vấn được cơ sở dữ liệu, vui lòng thử lại sau.');
            }
            logger.error(`[API] ${label}: query failed`);
            return sendError(res, 500, 'INTERNAL_ERROR', 'Lỗi nội bộ máy chủ.');
        }
    };
}

module.exports = { sendError, isDatabaseUnavailable, withDatabase };
