// [SP3-BE bổ sung cho SP3-FE-01] Phụ trách: Nguyễn Hữu Chính
// POST /api/simulator/runs: lưu một lượt mô phỏng của Virtual Simulator (frontend) vào simulator_runs,
// tách hẳn khỏi telemetry_logs/fall_events để không lẫn vào KPI phần cứng. Chống trùng theo run_id.
const { sendError, withDatabase } = require('./httpErrors');

const ID = /^[a-zA-Z0-9_-]{1,64}$/;
// 1 minute at the simulator's 200 ms step; ~70 kB in the frontend format, under express.json's 100 kB.
const MAX_SAMPLES = 300;
const MAX_AXIS_G = 64;
const RUN_KEYS = new Set(['run_id', 'source', 'samples']);
const ALERT_KEYS = new Set(['event_id', 'device_id', 'event', 'source', 'boot_id', 'uptime_ms', 'occurred_at', 'svm_peak', 'pitch']);

const STORE_RUN = `
    INSERT INTO simulator_runs (run_id, device_id, sample_count, samples, received_at)
    VALUES ($1, $2, $3, $4::jsonb, statement_timestamp() AT TIME ZONE 'UTC')
    ON CONFLICT (run_id) DO NOTHING
    RETURNING run_id
`;
const EXISTING_RUN = 'SELECT device_id, sample_count FROM simulator_runs WHERE run_id = $1';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const inRange = (value, min, max) => typeof value === 'number' && Number.isFinite(value)
    && value >= min && value <= max;

// Returns { run } or { message } for a 400 response. Only known sample fields are kept.
function parseRun(body) {
    if (!isPlainObject(body)) return { message: 'Body phải là JSON object { run_id, source, samples }.' };
    if (Object.keys(body).some(key => !RUN_KEYS.has(key))) {
        return { message: 'Body chỉ gồm "run_id", "source" và "samples".' };
    }
    if (typeof body.run_id !== 'string' || !ID.test(body.run_id)) {
        return { message: 'run_id chỉ gồm chữ, số, "_" hoặc "-", tối đa 64 ký tự.' };
    }
    if (body.source !== 'simulator') return { message: 'source phải là "simulator".' };
    if (!Array.isArray(body.samples) || body.samples.length === 0 || body.samples.length > MAX_SAMPLES) {
        return { message: `samples phải là mảng 1–${MAX_SAMPLES} mẫu.` };
    }
    const deviceId = body.samples[0]?.device_id;
    if (typeof deviceId !== 'string' || !ID.test(deviceId)) {
        return { message: 'device_id của mẫu chỉ gồm chữ, số, "_" hoặc "-", tối đa 64 ký tự.' };
    }
    const samples = [];
    for (const [index, sample] of body.samples.entries()) {
        const bad = `Mẫu #${index} không hợp lệ`;
        if (!isPlainObject(sample)) return { message: `${bad}: phải là object.` };
        if (sample.device_id !== deviceId) return { message: `${bad}: mọi mẫu phải cùng device_id.` };
        if (sample.run_id !== undefined && sample.run_id !== body.run_id) return { message: `${bad}: run_id khác lượt.` };
        if (sample.source !== undefined && sample.source !== 'simulator') return { message: `${bad}: source phải là "simulator".` };
        if (!Number.isSafeInteger(sample.sample_index) || sample.sample_index < 0) return { message: `${bad}: sample_index.` };
        if (!Number.isSafeInteger(sample.elapsed_ms) || sample.elapsed_ms < 0) return { message: `${bad}: elapsed_ms.` };
        for (const axis of ['ax', 'ay', 'az']) {
            if (!inRange(sample[axis], -MAX_AXIS_G, MAX_AXIS_G)) return { message: `${bad}: ${axis}.` };
        }
        if (!inRange(sample.svm, 0, MAX_AXIS_G)) return { message: `${bad}: svm.` };
        if (sample.pitch !== undefined && sample.pitch !== null && !inRange(sample.pitch, -180, 180)) {
            return { message: `${bad}: pitch.` };
        }
        samples.push({ sample_index: sample.sample_index, elapsed_ms: sample.elapsed_ms,
            ax: sample.ax, ay: sample.ay, az: sample.az, svm: sample.svm, pitch: sample.pitch ?? null });
    }
    return { run: { run_id: body.run_id, device_id: deviceId, samples } };
}

function createSimulatorController({ db, logger = console } = {}) {
    // Receipt is top-level { run_id, status: 'STORED', ... } as agreed with the frontend
    // (frontend/README.md); errors keep the shared { error } envelope.
    const storeRun = withDatabase(db, logger, 'POST /api/simulator/runs', async (req, res) => {
        const { run, message } = parseRun(req.body);
        if (!run) return sendError(res, 400, 'INVALID_SIMULATOR_RUN', message);
        const { rows } = await db.query(STORE_RUN,
            [run.run_id, run.device_id, run.samples.length, JSON.stringify(run.samples)]);
        if (rows.length === 1) {
            logger.info(`[Simulator] Stored run ${run.run_id} (${run.samples.length} samples) for ${run.device_id}`);
            return res.status(201).json({ run_id: run.run_id, status: 'STORED', duplicate: false,
                device_id: run.device_id, sample_count: run.samples.length });
        }
        // Retried upload: acknowledge again so the frontend can clear its buffer, never store twice.
        const existing = await db.query(EXISTING_RUN, [run.run_id]);
        const stored = existing.rows[0];
        if (!stored || stored.device_id !== run.device_id) {
            return sendError(res, 409, 'RUN_ID_CONFLICT', 'run_id đã được dùng cho thiết bị khác.');
        }
        return res.status(200).json({ run_id: run.run_id, status: 'STORED', duplicate: true,
            device_id: stored.device_id, sample_count: stored.sample_count });
    });

    // POST /api/simulator/alerts is intentionally separate from run storage: it is a
    // demo-only ingress that executes the same alert ingest pipeline as MQTT and marks
    // the event source as simulator so it never counts as hardware KPI evidence.
    const submitAlert = async (req, res) => {
        const ingest = req.app.get('fallguard:alertIngest');
        const body = req.body;
        if (!isPlainObject(body) || Object.keys(body).some(key => !ALERT_KEYS.has(key))) {
            return sendError(res, 400, 'INVALID_SIMULATOR_ALERT', 'Body alert không hợp lệ.');
        }
        if (body.source !== 'simulator' || typeof body.device_id !== 'string') {
            return sendError(res, 400, 'INVALID_SIMULATOR_ALERT', 'source phải là "simulator" và device_id là chuỗi.');
        }
        if (!ingest?.submit) return sendError(res, 503, 'ALERT_INGEST_NOT_CONFIGURED', 'Luồng cảnh báo chưa sẵn sàng.');
        let result;
        try {
            result = await ingest.submit(body.device_id, body);
        } catch {
            // Ingest rejects only while the server is shutting down.
            return sendError(res, 503, 'ALERT_INGEST_UNAVAILABLE', 'Luồng cảnh báo đang dừng.');
        }
        if (result.unavailable) return sendError(res, 503, 'ALERT_INGEST_UNAVAILABLE', 'Chưa lưu được cảnh báo, thử lại sau.');
        if (!result.accepted) return sendError(res, 400, 'INVALID_SIMULATOR_ALERT', result.reason);
        return res.status(202).json({ data: { event_id: result.event_id, status: 'ACCEPTED', source: 'simulator' } });
    };

    return { storeRun, submitAlert };
}

module.exports = { createSimulatorController, parseRun, MAX_SAMPLES };
