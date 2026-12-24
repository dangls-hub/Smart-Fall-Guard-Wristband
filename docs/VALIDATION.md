# Kiểm tra bản cập nhật thiết kế — 26/10/2026

## Đã chạy

- `git diff --check`: không có lỗi whitespace.
- `node --check backend/server.js`: cú pháp hợp lệ.
- `docker compose --env-file .env.example config --quiet`: cấu hình local hợp lệ.
- `docker compose --env-file .env.example -f docker-compose.yml -f docker-compose.tls.yml config --quiet`: cấu hình TLS hợp lệ.
- Kiểm tra JSON Compose sau merge: bản local chỉ map MQTT 1883; bản TLS chỉ map 8883, có đúng một mount cấu hình broker và PostgreSQL giữ loopback.
- Kiểm tra đường dẫn Markdown nội bộ và hai bản kế hoạch Spiral: hợp lệ, nội dung hai thư mục khớp nhau.
- Cài dependencies backend với `--ignore-scripts`; tạo package-lock.json.
- Smoke test backend bằng tiến trình riêng và cổng tạm: khởi động thành công, đọc HOST/PORT từ môi trường, CORS preflight trả 204 với origin cấu hình; API chưa triển khai trả 404. Tiến trình thử đã được dừng.

## Chưa thể xác nhận ở lượt kiểm tra 26/10/2026

Docker Engine chưa chạy nên chưa khởi động Mosquitto/PostgreSQL, chưa thử xác thực/ACL/TLS thực tế hoặc chạy SQL init. Chứng chỉ hiện có vẫn là placeholder; cần tạo cert và passwd thật theo DEPLOYMENT.md.

Chưa có phép đo phần cứng, pin, độ chính xác hoặc độ trễ đầu-cuối. Việc kiểm tra cấu hình và backend khung không thay thế nghiệm thu các chức năng đó.

## SP1-HW-01 và SP1-HW-02 — 18/12/2026

Xem [biên bản kiểm tra phần cứng](hardware/SP1_HARDWARE_VALIDATION.md) để đối chiếu bản sơ đồ, kết quả build và các ca chờ bo thật.

## SP1-BE-01 — 28/10/2026

SHA trước khi sửa: `5c1b1dffde00998a00c061d67bb2f9ca0bd71fe4`. Working tree ban đầu sạch; triển khai trên `feat/backend-server`. Các file ZIP/diff bàn giao được giữ ngoài checkout, không đưa vào commit. Checkout thực tế nằm trong thư mục con `Smart-Fall-Guard-Wristband` của workspace.

Đã triển khai Express + MQTT transport, không đánh dấu toàn bộ Spiral 1 hoàn thành. Không thay dependencies hoặc lockfile; chỉ thêm script `npm test`. Chưa có CSDL/API nghiệp vụ/ACK/cảnh báo/heartbeat/downlink/chống trùng event_id. Tránh nhân đôi listener chỉ bảo đảm một lần xử lý mỗi delivery của client, không loại bỏ các delivery trùng do QoS 1.

### Kiểm tra tự động và giới hạn ở lượt ban đầu (mock)

- Cài đúng lockfile: `npm.cmd ci --ignore-scripts --no-audit --no-fund` trong `backend`.
- Máy mặc định có Node 24.15.0; kiểm thử bằng **Node 22.23.4**, chạy `npm.cmd exec --yes --package=node@22 -- node --test test/mqttService.test.js test/server.test.js` trong `backend`. Khi Node 22 đã nằm trên PATH, dùng `npm test`.
- **13/13 test pass** bằng `node:test`: cấu hình thiếu/sai, bảo vệ log credentials, đọc CA tương đối từ gốc repo dù đổi cwd, tùy chọn xác minh TLS, SUBACK lỗi/từ chối, JSON đúng/sai, một client/listener, stop idempotent và deadline.
- Express thật + MQTT.js thật chạy trong tiến trình riêng: HTTP 404 cho API chưa triển khai, CORS preflight 204, HTTP vẫn phục vụ khi cổng broker không lắng nghe và MQTT tự reconnect. Peer MQTT mô phỏng trên TCP loopback trả CONNACK/SUBACK, gửi JSON đúng/sai và chủ động ngắt socket để xác minh reconnect: đúng một SUBSCRIBE mỗi kết nối và một lần xử lý mỗi delivery.
- Dừng khi đang reconnect và khi đang kết nối đều giải phóng HTTP/MQTT, tiến trình thoát mã 0. HTTP request dang dở bị ngắt khi hết thời hạn, tiến trình thoát mã 1. Cổng HTTP bị chiếm cũng đóng MQTT và thoát mã 1.
- Trên Windows, fixture phát `SIGINT`/`SIGTERM` bằng IPC rồi `process.emit` để chạy handler của ứng dụng. Chưa kiểm chứng việc hệ điều hành Unix gửi tín hiệu thật; không dùng `child.kill('SIGTERM')` trên Windows để tuyên bố graceful shutdown.
- **Broker thật ở lượt ban đầu: chưa kiểm tra được.** `docker version` (kiểm tra lại ngoài sandbox) báo không có pipe Docker Engine. Khi đó chưa có `.env` hoặc `broker/passwd`; không dùng mật khẩu mẫu để tuyên bố kết nối thành công. Peer TCP mô phỏng không kiểm chứng xác thực, Mosquitto ACL, publish → broker → backend hoặc TLS handshake/CA/SAN thật. Kết quả nghiệm thu local sau khi Docker chạy được ghi riêng bên dưới.

### ACL và reconnect

Giữ nguyên `broker/acl.conf`: backend đọc `telemetry`, `alert`, `status`, `sync`, `command_ack`; quyền ghi `commands`/`event_ack` chưa được sử dụng. Service gửi wildcard theo Spiral 1, không mở rộng quyền. Quyền đọc vẫn do [ACL Mosquitto](https://mosquitto.org/man/mosquitto-conf-5.html) kiểm soát; SUBACK thành công không chứng minh mọi suffix được phép đọc. Lượt nghiệm thu bên dưới đã xác nhận delivery telemetry và chặn publish chéo thiết bị trên broker thật; chưa kiểm tra toàn bộ ma trận quyền các suffix. Nếu bị từ chối subscribe, service log lỗi, không tự sửa ACL.

Service tự subscribe trong mỗi sự kiện `connect`, tắt `resubscribe` tự động của [MQTT.js](https://github.com/mqttjs/MQTT.js#client) để tránh gửi thêm SUBSCRIBE. Chỉ đăng ký listener `message` một lần. Lỗi broker được log bằng mã chẩn đoán đã lọc, không in URL hoặc thông báo lỗi thư viện có thể chứa credentials.

### Chạy và tự xác nhận

Dùng Node.js 22. Từ **gốc checkout**, nếu chưa có `.env`, copy `.env.example` rồi đặt cấu hình và mật khẩu backend thật theo README; không ghi đè `.env` đã có. Tài khoản backend cần khớp ACL hiện tại (`fallguard_backend`). Chuẩn bị broker/password file theo README; chỉ khởi động service Mosquitto, không cần PostgreSQL cho task này:

```powershell
docker compose up -d mosquitto
Push-Location backend
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm start
```

Mặc định HTTP ở `http://127.0.0.1:5000`. Khi broker sẵn sàng, phải thấy `Connected` rồi `Subscribed fallguard/v1/devices/+/+`. `GET /api/devices` vẫn trả 404 vì chưa có API nghiệp vụ. Dừng bằng Ctrl+C; log kết thúc là `HTTP and MQTT stopped`.

Terminal PowerShell khác, từ gốc checkout, gửi telemetry bằng **tài khoản thiết bị thật** đã được tạo (không dùng tài khoản backend để publish telemetry). Đoạn này dùng dependencies sẵn có và cấu hình broker/CA trong `.env`, không in mật khẩu:

```powershell
Push-Location backend
$deviceCredential = Get-Credential -UserName esp32_001 -Message 'Tai khoan MQTT thiet bi da tao tren broker'
$env:MQTT_DEVICE_USERNAME = $deviceCredential.UserName
$env:MQTT_DEVICE_PASSWORD = $deviceCredential.GetNetworkCredential().Password
try {
@'
const path = require('node:path');
require('dotenv').config({ path: path.resolve('..', '.env') });
const { readConfig } = require('./services/mqttService');
const device = process.env.MQTT_DEVICE_USERNAME;
if (!/^[a-zA-Z0-9_-]+$/.test(device)) throw new Error('Invalid device username');
const options = readConfig({ ...process.env, MQTT_USERNAME: device,
    MQTT_PASSWORD: process.env.MQTT_DEVICE_PASSWORD });
const client = require('mqtt').connect({ ...options, reconnectPeriod: 0 });
const timer = setTimeout(() => finish(true), 8000);
let done = false;
function finish(failed) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    console.log(failed ? 'Publish failed; check broker/configuration' : 'Sample sent; check backend log');
    process.exitCode = failed ? 1 : 0;
    client.end(failed);
}
client.on('error', () => finish(true));
client.on('connect', () => client.publish(`fallguard/v1/devices/${device}/telemetry`,
    JSON.stringify({ device_id: device, source: 'simulator', svm: 1.02 }),
    { qos: 0, retain: false }, error => finish(Boolean(error))));
'@ | node
} finally {
    Remove-Item Env:MQTT_DEVICE_USERNAME, Env:MQTT_DEVICE_PASSWORD
    Pop-Location
}
```

Backend phải log topic telemetry cùng object JSON chứa `source: 'simulator'`. Chỉ xác nhận sau khi thực sự thấy log backend; kết quả chạy thực tế được ghi bên dưới. Có thể đổi payload thành `'{broken-json'` trong lệnh publish để thấy `Invalid JSON`, sau đó gửi JSON đúng lần nữa. Ngắt/khởi động lại Mosquitto để kiểm tra reconnect; gửi một mẫu mới và đối chiếu một dòng log nhận tương ứng.

## Nghiệm thu Mosquitto thật local — 28/10/2026

Tiếp tục trên `feat/backend-server`, PR [#4](https://github.com/dangls-hub/Smart-Fall-Guard-Wristband/pull/4). Không tạo nhánh/PR mới và giữ PR ở Draft. Mã transport không cần sửa sau lượt thử này; bổ sung test tích hợp có thể chạy lại và bằng chứng thực tế.

### Môi trường và chuẩn bị

- Windows, Docker Desktop **4.95.0**, Engine **29.8.2**, Linux containers / WSL2.
- Backend **Node.js 22.23.4**, **MQTT.js 5.16.1** theo `backend/package-lock.json` hiện có.
- Broker **Mosquitto 2.1.2**, image `eclipse-mosquitto:2`, digest `sha256:860aeb5d63ce509508f6dcfb2bc8a1c1dd2bc60555b562b45ce90e52d8dabb0f`.
- MQTT **không TLS**, `127.0.0.1:1883`, xác thực username/password và ACL hiện tại. Chỉ khởi động service `mosquitto`; PostgreSQL không được khởi động.
- Trước khi chuẩn bị, `.env` và `broker/passwd` đều chưa tồn tại. Đã tạo mới credentials ngẫu nhiên local cho `fallguard_backend`, `esp32_001`, `esp32_002`; không dùng mật khẩu mẫu, không ghi đè password file có sẵn. Password file chứa hash tạo bởi `mosquitto_passwd`; giá trị mật khẩu không xuất hiện trong lệnh, Git hoặc log bàn giao.
- `.env` có POSTGRES_PASSWORD ngẫu nhiên chỉ để Compose nội suy cấu hình; không kết nối hoặc khởi động PostgreSQL. Hai file credentials vẫn nằm local và được `.gitignore` loại trừ. Giữ nguyên `broker/acl.conf`, `broker/mosquitto.conf` và Compose.
- Broker có cảnh báo owner/mode của `passwd` và `acl.conf` trên Windows bind mount. Bản 2.1.2 vẫn khởi động và các phép thử bên dưới pass; chưa xử lý quyền file/container trong phạm vi backend.

### Lệnh và kết quả thực tế

Từ gốc repo đã chạy `docker compose config --quiet`, `docker compose up -d mosquitto`. Backend/test chạy bằng đúng binary Node 22; bài test là `node --test test/mosquitto.integration.js` trong `backend` (tương đương script `npm run test:mosquitto` khi Node 22 trên PATH).

**Kết quả: cả 7 ca tích hợp pass, TAP báo 8/8 test pass khi tính cả test cha; 0 fail, 0 skip. Không dùng mock MQTT hoặc broker.** Test khởi động Express thật cùng service MQTT mặc định; các publisher/subscriber đều kết nối Mosquitto qua TCP thật.

| Ca thử | Bằng chứng/kết quả |
|---|---|
| Backend đăng nhập và subscribe | Broker ghi client dùng `fallguard_backend`; backend log `Connected` và `Subscribed fallguard/v1/devices/+/+ (QoS 1)`. HTTP trả 404 cho API chưa triển khai. |
| Telemetry hợp lệ | `esp32_001` publish telemetry QoS 0, retain=false; backend log đúng topic và object đã parse, khớp payload gửi. |
| JSON lỗi rồi JSON đúng | `{broken-json` sinh `Invalid JSON ... message ignored`; mẫu `after-invalid` tiếp theo được nhận và HTTP vẫn trả lời. |
| ACL chặn publish chéo thiết bị | Observer bằng tài khoản backend subscribe đúng `esp32_002/telemetry`, nhận mẫu hợp lệ do `esp32_002` gửi trước và sau phép thử. `esp32_001` publish vào nhánh `esp32_002` với marker riêng; chờ 1.5 giây và xác nhận cả observer lẫn backend nhận **0** bản marker bị cấm. Không dùng callback publish/PUBACK để kết luận ACL cho phép hay từ chối. |
| Dừng broker | `docker compose stop -t 3 mosquitto` thành công; backend log offline, reconnect và ECONNREFUSED. Hai lần HTTP GET vẫn trả 404. |
| Khởi động lại broker | `docker compose start mosquitto` thành công; cùng client backend kết nối lại, subscribe lại. Có tổng cộng 2 log SUBACK qua 2 kết nối, vẫn chỉ 1 listener `message`; mẫu `after-restart` được xử lý đúng 1 lần. Broker log cùng client ID trước/sau restart. |
| Đóng ứng dụng | `shutdown()` đóng HTTP và MQTT thật; MQTT client báo disconnected và cổng HTTP trả ECONNREFUSED. |

### Ctrl+C thật trong terminal

Đã chạy trực tiếp `node backend/server.js` bằng binary Node 22 trong PTY, dùng HOST/PORT từ `.env`: **127.0.0.1:5000**. Một client thiết bị thật gửi mẫu `sp1be01-terminal-before-ctrlc` qua Mosquitto; backend log đúng mẫu, HTTP GET trả 404.

Sau phím Ctrl+C thật (`\x03` vào terminal, không dùng fixture IPC hay `process.emit`):

```text
[App] Shutting down HTTP and MQTT
[MQTT] Connection closed
[MQTT] Client stopped
[App] HTTP and MQTT stopped
After Ctrl+C: HTTP 127.0.0.1:5000 ECONNREFUSED (port released)
```

Kiểm tra tiến trình không còn Node chạy `backend/server.js`; broker ghi MQTT client của backend ngắt kết nối. Terminal/PowerShell wrapper trả mã 1 sau Ctrl+C; không ghi nhận riêng exit code của tiến trình Node trong PTY. Kết luận giải phóng tài nguyên dựa trên log shutdown, broker disconnect, cổng đã đóng và tiến trình đã kết thúc, không suy từ exit code wrapper. Ca `shutdown()` tự động phía trên pass; không đánh đồng hai cách dừng.

### Log bàn giao và giới hạn

- [TAP và log ứng dụng đã lọc secrets](evidence/SP1-BE-01-mosquitto-local.log).
- [Log broker chọn lọc: phiên bản, auth, restart và disconnect](evidence/SP1-BE-01-mosquitto-broker.log).
- [Ghi nhận Ctrl+C thật và kiểm tra tài nguyên](evidence/SP1-BE-01-ctrl-c.log).

**Đã kiểm chứng:** MQTT local, publish → Mosquitto thật → backend, đăng nhập bằng các tài khoản hợp lệ, subscribe, lỗi JSON, restart, chặn ghi chéo telemetry theo ACL, shutdown và Ctrl+C trên môi trường nêu trên.

**Chưa kiểm chứng:** TLS handshake/CA/SAN thật, toàn bộ ma trận ACL ngoài ca telemetry, SIGTERM từ hệ điều hành Unix, firmware/phần cứng hoặc đầu-cuối dashboard. SP1-BE-02 vẫn chưa triển khai; `/api/devices` trả 404 được dùng để kiểm tra HTTP liveness, không phải endpoint nghiệp vụ. Không đánh dấu toàn bộ Spiral 1 hoàn thành.

### Chạy lại bài nghiệm thu thật

Chỉ dùng broker local dành cho thử nghiệm vì bài test chủ động stop/start service Mosquitto. Giữ nguyên `.env`/password file đã có; nếu thiếu tài khoản, phối hợp cấp tài khoản thiết bị và nhập mật khẩu tương ứng vào `.env`, không tạo lại password file bằng `-c` trên file có sẵn. Cần hai username thiết bị khác nhau, đúng định dạng device_id, có quyền ghi nhánh của mình theo ACL hiện tại.

```text
MQTT_HOST=127.0.0.1
MQTT_PROTOCOL=mqtt
MQTT_USERNAME=fallguard_backend
MQTT_TEST_DEVICE1_USERNAME=esp32_001
MQTT_TEST_DEVICE1_PASSWORD=<mật khẩu thiết bị 1 đã cấp>
MQTT_TEST_DEVICE2_USERNAME=esp32_002
MQTT_TEST_DEVICE2_PASSWORD=<mật khẩu thiết bị 2 đã cấp>
```

Các dòng mật khẩu trên chỉ mô tả trường cần đặt trong `.env` local; không phải credentials đã sử dụng. Giữ MQTT_PORT/MQTT_PASSWORD hợp lệ và POSTGRES_PASSWORD không rỗng để Compose kiểm tra cấu hình, dù chỉ chạy Mosquitto.

```powershell
# Từ gốc checkout, Docker Desktop phải đang chạy Linux containers.
docker compose up -d mosquitto
Push-Location backend
# Dùng Node 22 trên PATH:
npm run test:mosquitto
# Hoặc dùng Node 22 tạm thời, không nâng cấp dependencies:
npm.cmd exec --yes --package=node@22 -- node --test test/mosquitto.integration.js
Pop-Location
```

Bài test dừng backend và client kiểm thử khi kết thúc, còn Mosquitto được để chạy lại. Ca Ctrl+C thật được kiểm tra riêng trong terminal theo mô tả trên; script tích hợp tự động gọi `shutdown()`, không mô phỏng Ctrl+C.

## SP1-BE-02 — 30/10/2026

Base sau fetch: `add6efc1a3ac3bad921af0bae8b6af397abb8015` (`origin/main`), khớp snapshot đã review. PR #4 đã merge trước task này. Working tree ban đầu sạch, chưa có staged/untracked changes. Không tìm thấy AGENTS.md, CONTRIBUTING hoặc PR template; README chỉ phân công nhánh chuyên trách, không bắt buộc duy nhất một nhánh. Theo yêu cầu task, dùng nhánh riêng `feat/sp1-be02-api-scaffold` từ origin/main.

Đã khai báo hai GET route `/api/devices` và `/api/events`, chuyển tới handler tương ứng trong controller hiện có. Mỗi handler trả **501**, `application/json; charset=utf-8`, với duy nhất envelope `error` gồm `code: NOT_IMPLEMENTED` và thông báo riêng cho endpoint. Không đọc CSDL, không trả dữ liệu giả hoặc danh sách rỗng như thể đã query. Query/filter không được áp dụng; request có query vẫn trả cùng 501. Route không tồn tại vẫn 404.

Đã chạy **toàn bộ `npm test` bằng Node.js 22.23.4: 17/17 pass, 0 fail, 0 skip**. Máy mặc định Node 24; lượt này đưa thư mục binary Node 22 lên đầu PATH và chạy npm CLI bằng binary Node 22 để cả npm và lifecycle script `node --test test/*.test.js` đều dùng đúng phiên bản:

```powershell
# Trong backend; $node22 trỏ tới binary Node 22 có sẵn trên máy.
$env:Path = (Split-Path -Parent $node22) + ';' + $env:Path
node --version
& $node22 'C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js' test
# Khi Node 22 đã là phiên bản mặc định trên PATH, chỉ cần: npm test
```

- 4 test HTTP mới trong `backend/test/api.test.js`: hai endpoint trả status/Content-Type/JSON đúng hợp đồng, query chưa hỗ trợ vẫn 501, đường dẫn không tồn tại trả 404. Test mount router vào Express độc lập và gọi TCP loopback thật, không import server/MQTT/database, không cần broker hay PostgreSQL.
- 13 test BE-01 vẫn pass: cấu hình MQTT, JSON/SUBACK, client/listener, reconnect, HTTP/CORS khi broker không sẵn sàng, shutdown và cổng HTTP bị chiếm. Chỉ cập nhật kỳ vọng HTTP liveness của `/api/devices` từ 404 sang 501, giữ các phép kiểm tra lifecycle.
- `backend/test/mosquitto.integration.js` cũng đổi kỳ vọng và thông báo liveness 404 → 501 để khớp API hiện tại; **chưa chạy lại Mosquitto integration trong lượt BE-02**. Không tự stop/start broker hoặc chạy PostgreSQL. Kết quả/log ngày 28/10 ở trên và trong `docs/evidence/` được giữ nguyên, không sửa thành kết quả mới; HTTP 404 trong các log đó là hành vi lịch sử trước BE-02.
- Giữ nguyên server.js, mqttService.js, CORS, .env, HOST/PORT, shutdown và dependencies/lockfile. Không mở endpoint telemetry/resolve/commands, không sửa schema/helper, ingest, ACK/dedup, Socket.io, webhook, heartbeat, frontend, firmware hoặc TLS.

Tài liệu `API_DOCUMENTATION.md` tách response 501 hiện tại, route chưa tồn tại 404 và ví dụ 200 **dự kiến ở Spiral 2**; ví dụ dùng các cột schema nền hiện có, ghi rõ migration event_id/timezone còn cần phối hợp. Các yêu cầu xác thực/phân quyền trước mở API ra ngoài được giữ.

Triển khai và test đã có bằng chứng như trên; **được reviewer chấp nhận: chờ review**. Không tự tick nghiệm thu reviewer hoặc đánh dấu toàn bộ Spiral 1 hoàn thành. Xem báo cáo bàn giao ngoài repo để đối chiếu BE02-1 đến BE02-7, commit và Draft PR.


## SP1-INF-02 — 04/11/2026

Base: `2f47f2f` trên `chore/swap-nam-tien-assignments`. Ban đầu chỉ có `backend/check-db.js` chưa được Git theo dõi. Hoàn thiện `database/db_helper.js`, chuyển script kiểm tra sang helper, thêm test và tài liệu; không đổi dependencies, lockfile, schema SQL hoặc API nghiệp vụ.

Môi trường: Linux, Node.js **22.22.1**, PostgreSQL image `postgres:17-alpine`, database `fallguard_db`, role `fallguard`, TCP `127.0.0.1:5432`. Credentials đọc từ `.env` local, không ghi mật khẩu vào repo/log. PostgreSQL đã chạy sẵn trên volume hiện có.

Đã chạy thực tế:

- RED: `node --test test/dbHelper.test.js` thất bại 3/3 vì helper chưa có `createDatabase`; sau triển khai đạt 3/3.
- `npm test` trong `backend`: **20/20 pass**, 0 fail/skip (17 test cũ và 3 test helper).
- `node --test test/postgres.integration.js` (tương đương `npm run test:postgres`): **3/3 pass**, 0 fail/skip. PostgreSQL thật trả đủ 4 bảng nền; query có tham số giữ nguyên chuỗi chứa ký tự SQL; lỗi SQL `22012` không ngăn query tiếp theo; đóng pool nhiều lần thành công và query sau đóng bị từ chối. Sai mật khẩu ngẫu nhiên trả `28P01`. Peer TCP local ngắt trước handshake làm query reject và helper vẫn đóng được.
- `node backend/check-db.js` (tương đương `npm run check:db` trong backend): exit 0, đúng database/role và `Schema OK: devices, telemetry_logs, fall_events, command_logs`.
- Thử tạm bỏ chặn cổng 0: test invalid port thất bại đúng dự kiến; đã khôi phục điều kiện hợp lệ 1–65535.
- `git diff --check` và đối chiếu hai thư mục Spiral: đạt.

Sandbox ban đầu chặn stream của Node test runner; các kết quả test ở trên được chạy ngoài sandbox theo phê duyệt. Các test PostgreSQL chỉ đọc/truy vấn biểu thức, không sửa schema hoặc dữ liệu bền vững, không restart service.

Giới hạn: chưa thử init schema trên volume mới hoặc giữ dữ liệu qua restart; chưa thử ngắt kết nối sau khi session PostgreSQL đã thiết lập, lỗi idle hoặc timeout khi server không phản hồi. Chưa có transaction API, MQTT ingest, ACK/dedup, TLS hoặc heartbeat. Không đánh dấu toàn bộ Spiral 1 hoàn thành hay nghiệm thu thay reviewer. Hướng dẫn và hợp đồng helper tại [DATABASE.md](DATABASE.md).


## SP2-BE-02 — 18/12/2026

Base: `7a8b8f7` (`origin/main`, đã gồm PostgreSQL helper, MQTT TLS và heartbeat của Nam). Nhánh `feat/sp2-be02-rest-apis`. Working tree ban đầu sạch.

Đã triển khai bốn endpoint đọc/ghi PostgreSQL thật: `GET /api/devices`, `GET /api/devices/:id/telemetry`, `GET /api/events`, `POST /api/events/:id/resolve`. Router thành factory `createApiRouter({ db })`. `server.js` tạo **một pool dùng chung** cho REST và heartbeat khi có đủ cấu hình DB, gắn error handler JSON cho `/api`. Lỗi CSDL được phân loại 503/500 với message cố định. Không đổi schema, helper, heartbeat, dependencies hoặc lockfile. Hợp đồng chi tiết tại [API_DOCUMENTATION.md](API_DOCUMENTATION.md).

Môi trường: Windows 11, Node.js **22.23.4**. PostgreSQL thật dùng container tạm `postgres:17-alpine` (cùng image Compose) trên `127.0.0.1:55432`, timezone server UTC, nạp `database/schema.sql`. Database thử: `fallguard_api_test_sp2be02` và `fallguard_heartbeat_sp2be02`. Mật khẩu ngẫu nhiên, không ghi vào repo. Container được xóa sau khi chạy.

Đã chạy thực tế:

- `npm test`: **32/32 pass**, 0 fail/skip. Trong đó 13 test `api.test.js` qua HTTP thật với CSDL giả lập:
  - dữ liệu/tham số SQL của 4 endpoint;
  - 400 cho `device_id`, `id`, `date` sai, kèm kiểm tra không truy vấn CSDL;
  - 404 thiết bị/sự kiện không tồn tại;
  - resolve idempotent;
  - JSON body lỗi → 400 JSON;
  - thiếu cấu hình → 503;
  - mất kết nối/timeout → 503, lỗi SQL khác → 500;
  - response và log không lộ SQL/giá trị;
  - ngày mặc định theo giờ Việt Nam.
- `server.test.js` dùng peer TCP luôn ngắt kết nối thay cho PostgreSQL. Liveness `/api/devices` đổi kỳ vọng từ 501 sang 503 `DATABASE_UNAVAILABLE`. Các kiểm tra lifecycle, CORS, reconnect và shutdown giữ nguyên.
- `npm run test:api-postgres` trên PostgreSQL thật: **5/5 pass**.
  - Thiết bị ONLINE có `last_seen` cũ hơn 60 giây trả OFFLINE.
  - Telemetry trả đúng 50/55 mẫu mới nhất, theo thứ tự cũ → mới, thời gian UTC.
  - Ranh giới ngày `Asia/Ho_Chi_Minh`: 16:59:59.999Z thuộc hôm trước, 17:00:00Z thuộc hôm sau.
  - Sự kiện tạo bằng `DEFAULT CURRENT_TIMESTAMP` xuất hiện trong danh sách hôm nay.
  - Resolve đổi `is_resolved` trong CSDL một lần, lần hai `already_resolved: true`.
  - Dữ liệu thử được xóa hết (kiểm tra còn 0 dòng).
- Mutation: tạm đổi múi giờ ngày sang `UTC` làm test tích hợp thất bại 3/5 như dự kiến; đã khôi phục.
- `node --test test/heartbeat.integration.js` qua `server.js` đã sửa (pool dùng chung): **1/1 pass**, OFFLINE sau 19,838 giây.
- Smoke `node server.js` với PostgreSQL thật và `curl.exe`: 200 cho devices/telemetry/events, 404 `DEVICE_NOT_FOUND`/`EVENT_NOT_FOUND`, 400 `INVALID_DATE`.

`test/mosquitto.integration.js` đổi kỳ vọng liveness 501 → 200 hoặc 503, **chưa chạy lại** vì bài này dừng/khởi động lại broker. Log ngày 28/10 trong `docs/evidence/` giữ nguyên là hành vi lịch sử.

Giới hạn còn lại:

- Chưa có ingest telemetry/alert MQTT → CSDL, nên dữ liệu thật chỉ có từ heartbeat (`devices`).
- `battery_level` đang là mặc định 100 của schema, chưa phải số đo.
- Chưa có `event_id`/`occurred_at`/`resolved_at` và index telemetry; cần migration phối hợp Nam.
- Chưa có xác thực/phân quyền: giữ backend ở loopback.

Không tự đánh dấu nghiệm thu reviewer hoặc hoàn thành Spiral 2.

### Sửa lỗi review REST — 18/12/2026

Base: `8a5a1f0` trên `feat/sp2-be02-rest-apis`. Sửa thứ tự shutdown để pool dùng chung chỉ đóng sau khi HTTP request đang chạy, MQTT và heartbeat kết thúc; giữ deadline tổng. Helper thêm startup option UTC cho mọi connection để giá trị mặc định trong cột TIMESTAMP không phụ thuộc timezone PostgreSQL.

Môi trường kiểm thử: Linux, Node.js 22.22.1, PostgreSQL 17 Alpine trong container tạm trên loopback, cấu hình server `timezone=Asia/Ho_Chi_Minh`. Dùng hai database thử `fallguard_api_review` và `fallguard_heartbeat_review`, không dùng dữ liệu triển khai.

- Trước sửa: test hồi quy shutdown nhận 503 thay vì 200. Test timezone trên hai connection của pool nhận `Asia/Ho_Chi_Minh` thay vì UTC; test sự kiện vừa tạo xuất hiện trong ngày hiện tại cũng thất bại.
- Sau sửa: `npm test` đạt **33/33**, gồm test HTTP thật giữ truy vấn đầu của telemetry trong trạng thái chờ rồi gọi shutdown; request hoàn tất cả hai truy vấn, trả 200, sau đó pool đóng. Pool trong test này được giả lập để điều khiển thứ tự; MQTT dùng client thật với cổng loopback không có broker.
- `node --test backend/test/api.integration.js backend/test/postgres.integration.js` đạt **9/9** trên PostgreSQL thật có timezone mặc định khác UTC. Hai connection đồng thời đều dùng UTC; sự kiện dùng DEFAULT CURRENT_TIMESTAMP trả timestamp đúng và nằm trong ngày hiện tại; các ca ranh giới ngày, resolve, query và lỗi kết nối vẫn đạt.
- `node --test backend/test/heartbeat.integration.js` đạt **1/1**, chuyển OFFLINE sau **19,755 giây**, shutdown hoàn tất. Bài này dùng peer MQTT qua TCP và PostgreSQL thật, không kiểm chứng Mosquitto/TLS.

Không chạy lại nghiệm thu Mosquitto. Không tự chuyển đổi timestamp cũ; quy trình phân loại dữ liệu theo timezone nguồn được bổ sung trong DATABASE.md. Không đổi schema, dependency hoặc hợp đồng API.

## SP2-BE-01 — 18/12/2026

Base: `dcd888e` (đầu `feat/sp2-be02-rest-apis`, gồm REST API và sửa shutdown/UTC của Nam). Nhánh `feat/sp2-be01-socket-gateway` xếp chồng trên SP2-BE-02, nên cần merge SP2-BE-02 trước.

Đã triển khai luồng cảnh báo ngã: MQTT `fallguard/v1/devices/{device_id}/alert` → kiểm tra payload → một câu SQL upsert thiết bị và chèn `fall_events` chống trùng theo `(device_id, event_id)` → sau commit publish `event_ack` `STORED` (QoS 1, không retain) → Socket.io `EMERGENCY_FALL_DETECTED` tới phòng `device:{device_id}`. Gửi lặp vẫn được ACK lại nhưng không phát socket lần hai. Lỗi CSDL thì không ACK, để thiết bị tự gửi lại. Bỏ qua gói retained và payload sai, có log cảnh báo. Giới hạn 100 alert đang xử lý. Payload socket có cùng dạng với `GET /api/events`. Hợp đồng chi tiết: [REALTIME_ALERTS.md](REALTIME_ALERTS.md).

Schema: thêm [migration 001](../database/migrations/001_fall_events_ingest.sql) (6 cột `event_id`, `source`, `boot_id`, `uptime_ms`, `occurred_at`, `received_at` và unique index). Migration idempotent. `database/schema.sql` được cập nhật tương ứng, **cần Nam review**. Dependency mới chỉ có devDependency `socket.io-client` 4.8.4 cho test. Lockfile nâng `ws` 8.22.0 → 8.23.3 theo yêu cầu của `engine.io-client`.

Môi trường: Windows 11, Node.js **22.23.4**. PostgreSQL thật dùng container tạm `postgres:17-alpine` trên `127.0.0.1:55433`, cấu hình server `timezone=Asia/Ho_Chi_Minh`. Mật khẩu ngẫu nhiên, không ghi vào repo. Container được xóa sau khi chạy.

Đã chạy thực tế:

- `npm test`: **47/47 pass**.
  - 9 test `alertIngest.test.js`:
    - alert mới;
    - trùng lặp;
    - CSDL lỗi thì không ACK;
    - publish ACK lỗi;
    - topic lạ, retained, payload sai;
    - các ca chấp nhận và từ chối của `parseAlert`;
    - `stop()` chờ xử lý dở;
    - back-pressure ở 100.
  - 5 test `socketService.test.js` với `socket.io-client` thật:
    - cách ly phòng;
    - leave và ID sai;
    - giới hạn 50 phòng;
    - CORS preflight;
    - `close()` ngắt client và dừng lắng nghe.
- `npm run test:alert-postgres`: **5/5 pass** trên cả hai trường hợp:
  - database tạo từ schema cũ của `origin/main` rồi chạy migration hai lần (7 → 13 cột);
  - database tạo từ `schema.sql` mới.

  Bài này dùng `startServer` thật với peer MQTT qua TCP. Kiểm tra gồm:
  - có dòng trong CSDL;
  - ACK đúng topic, QoS 1, không retain;
  - có sự kiện socket, và payload socket giống REST;
  - gửi trùng thì chỉ có 1 dòng và 1 sự kiện;
  - gói retained và payload sai bị bỏ qua.

  Độ trễ 30 alert liên tiếp (nhận → ACK và socket):
  - schema cũ: trung bình 4,0 ms, p95 5,1 ms, tối đa 6,1 ms;
  - schema mới: trung bình 4,1 ms, p95 5,6 ms, tối đa 6,5 ms.
- Mutation:
  - tạm cho phát socket cả khi trùng: test tích hợp trùng lặp thất bại;
  - tạm ACK trước khi lưu: `alertIngest.test.js` thất bại 3/9.

  Cả hai đã được khôi phục.
- `npm run test:api-postgres` trên schema mới: **6/6 pass**.
- `node --test test/heartbeat.integration.js`: **1/1 pass**, chuyển OFFLINE sau 19,843 giây.
- Smoke với Mosquitto 2 thật dùng `mosquitto.conf` và `acl.conf` của dự án (broker tạm, tài khoản tạm `fallguard_backend`, `esp32_001`, `esp32_002`): **pass**.
  - `esp32_001` gửi alert: nhận sự kiện socket và ACK `STORED` sau 46,6 ms (gồm kết nối CSDL lần đầu).
  - Gửi lại cùng `event_id`: vẫn 1 sự kiện socket, 2 ACK.
  - `esp32_002` giả mạo topic của `esp32_001`: ACL chặn, không ghi CSDL, `esp32_002` không nhận ACK nào.

Chưa chạy: `npm run test:mosquitto` (bài dừng/khởi động lại broker), ESP8266 thật qua Wi-Fi, TLS.

Giới hạn còn lại:

- Socket.io chưa có xác thực: client nào kết nối được đều join được mọi phòng thiết bị. Giữ backend ở loopback hoặc mạng tin cậy.
- Chưa xử lý `sync` (gửi bù offline), `telemetry`, `commands`. Firmware và dashboard chưa dùng hợp đồng mới.
- Volume PostgreSQL đã có dữ liệu cần chạy migration 001 thủ công ([DATABASE.md](DATABASE.md#migration-001--ingest-cảnh-báo-ngã)).

Không tự đánh dấu nghiệm thu reviewer hoặc hoàn thành Spiral 2.

## SP3-BE-02 — 19/12/2026

Base: `8e09b1c` (`main`, gồm SP2-BE-02 và SP2-BE-01). Nhánh `feat/sp3-be02-command-downlink`. Working tree ban đầu sạch.

Đã triển khai lệnh downlink:

- `POST /api/devices/:id/command` với whitelist `CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD` và kiểm tra `params` theo từng action (khóa lạ, kiểu, khoảng ngưỡng theo FSM nền và dải ±8 g).
- Thứ tự: một câu SQL ghi `command_logs` (`PENDING`, chỉ khi thiết bị tồn tại) → publish `fallguard/v1/devices/{id}/commands` QoS 1, không retain → `SENT` sau PUBACK → 202 kèm `command_id`. Broker chưa kết nối, publish lỗi hoặc quá 3 giây không có PUBACK → `FAILED`, 503 `MQTT_UNAVAILABLE`.
- `command_ack` (`APPLIED`/`REJECTED`) qua bộ ghép `onMessage` sẵn có trong `server.js`: bỏ qua retained, payload sai, `device_id` khác topic; ack đầu tiên thắng, ack trùng/không tồn tại không đổi dữ liệu; tối đa 100 ack đang ghi; shutdown chờ ghi xong trước khi đóng pool.
- `GET /api/devices/:id/commands`: 20 lệnh gần nhất, chuyển `TIMEOUT` lười cho lệnh quá `expires_at` (60 giây).
- `mqttService` thêm `isConnected()` để từ chối lệnh khi offline thay vì để MQTT.js xếp hàng.

Schema: [migration 003](../database/migrations/003_command_logs.sql) thêm 6 cột vào `command_logs` có sẵn cùng 2 chỉ mục; idempotent. `database/schema.sql` cập nhật tương ứng, **cần Nam review**. `broker/acl.conf` không đổi (đã cho backend ghi `commands`, đọc `command_ack`). Không thêm dependency; `package.json` chỉ thêm script `test:command-postgres`. Hợp đồng: [API_DOCUMENTATION.md](API_DOCUMENTATION.md#post-apidevicesidcommand), [MQTT_TOPICS_SPEC.md](MQTT_TOPICS_SPEC.md#lệnh-downlink--sp3-be-02).

Môi trường: Linux (container cloud), Node.js **22.23.5**. PostgreSQL thật dùng container tạm `postgres:17-alpine` (PostgreSQL 17.12) trên `127.0.0.1:55434`, cấu hình server `timezone=Asia/Ho_Chi_Minh`. Mosquitto thật dùng container tạm `eclipse-mosquitto:2` (2.1.4) trên `127.0.0.1:51883` với `mosquitto.conf` và `acl.conf` của dự án. Mật khẩu PostgreSQL và tài khoản MQTT tạm (`fallguard_backend`, `esp32_001`, `esp32_002`) sinh ngẫu nhiên, không ghi vào repo.

Đã chạy thực tế:

- `npm ci` rồi `npm test`: **68/68 pass** (trước task: 47). Mới:
  - 14 test `commandService.test.js`:
    - insert trước publish, rồi `SENT` (không hạ `ACKED` về `SENT` khi ack đến trước PUBACK);
    - thiết bị không tồn tại, CSDL lỗi khi insert: không publish;
    - publish lỗi, broker mất kết nối, timeout PUBACK: `FAILED`;
    - đã publish nhưng không ghi được `SENT`;
    - ack `APPLIED`/`REJECTED`, ack trùng/không tồn tại, retained, sai thiết bị, payload sai, CSDL lỗi;
    - `stop()` chờ ghi dở, sau đó bỏ qua ack và từ chối lệnh mới;
    - back-pressure ở 100;
    - ma trận `parseCommand` (chấp nhận/từ chối) và `parseAck`.
  - 6 test `commandApi.test.js` qua HTTP thật: 202 và thứ tự insert → publish → sent, ma trận 400 không chạm CSDL/MQTT, 404, 503 `MQTT_UNAVAILABLE`, 503/500 CSDL, `GET` lịch sử với timeout lười.
  - 1 test `mqttService.test.js` cho `isConnected()`.
- `npm run test:command-postgres`: **6/6 pass** trên cả hai database:
  - `fallguard_command_old`: tạo từ `schema.sql` của `main` rồi chạy migration 001 và 003 hai lần (`command_logs` 5 → 11 cột);
  - `fallguard_command_new`: tạo từ `schema.sql` mới.

  Bài này dùng `startServer` thật với peer MQTT qua TCP. Kiểm tra gồm:
  - 202 `SENT`, dòng CSDL `SENT`, `created_at`/`sent_at` là UTC, `expires_at` = +60 s;
  - gói `commands` QoS 1, không retain, payload đúng hợp đồng;
  - ack sai thiết bị/retained/`device_id` khác topic bị bỏ qua; `APPLIED` → `ACKED`; ack sau đó và ack lạ không đổi dữ liệu;
  - 400 và 404 không tạo dòng, không publish;
  - lệnh quá hạn hiện `TIMEOUT`, ack muộn `REJECTED`/`EXPIRED` vẫn được ghi;
  - broker tắt: 503 `MQTT_UNAVAILABLE`, dòng `FAILED`/`PUBLISH_FAILED`, không publish;
  - dữ liệu thử được xóa (kiểm tra còn 0 dòng).
- Chạy lại suite cũ trên cùng PostgreSQL 17:
  - `npm run test:alert-postgres`: **5/5 pass** (30 alert: trung bình 3,8 ms, p95 5,8 ms, tối đa 41,9 ms);
  - `npm run test:api-postgres`: **6/6 pass**;
  - `npm run test:postgres`: **3/3 pass**;
  - `node --test test/heartbeat.integration.js`: **1/1 pass**.
- Mutation:
  - tạm publish trước khi insert: `npm test` thất bại **10/68**;
  - tạm bỏ điều kiện `device_id` khi ghi ack: `test:command-postgres` thất bại ở ca ack sai thiết bị.

  Cả hai đã được khôi phục; `npm test` lại 68/68.
- Smoke với Mosquitto 2 thật và ACL dự án (script tạm, không commit): **pass**.
  - `POST` `FIND_DEVICE` cho `esp32_001` → 202 `SENT`; `esp32_001` nhận `commands` QoS 1, không retain sau 58,4 ms (gồm kết nối CSDL lần đầu).
  - `esp32_002` subscribe topic `commands` của `esp32_001`: broker trả SUBACK nhưng ACL không giao bản tin nào (0 bản tin).
  - `esp32_002` publish `command_ack` giả mạo lên topic của `esp32_001`: ACL chặn, dòng vẫn `SENT`.
  - `esp32_001` gửi `APPLIED` → dòng `ACKED`; `GET /api/devices/esp32_001/commands` trả `ACKED`.

Chưa chạy: `npm run test:mosquitto` (bài dừng/khởi động lại broker), TLS (`mqtts`), ESP8266 thật (firmware chưa xử lý `commands`), dashboard gọi API.

Giới hạn còn lại:

- Firmware chưa triển khai `commands`/`command_ack`; hợp đồng mới cần Tiến xác nhận (đặc biệt khoảng `CONFIG_THRESHOLD`, cách xử lý `expires_at` khi chưa đồng bộ giờ, chống trùng theo `command_id`).
- `TIMEOUT` chỉ được ghi khi đọc lịch sử; không có job nền, không có Socket.io báo trạng thái lệnh.
- Timeout PUBACK 3 giây đánh dấu `FAILED` nhưng gói QoS 1 có thể vẫn tới thiết bị sau đó; ack thật khi đó ghi đè `FAILED`.
- Chưa có xác thực/phân quyền và giới hạn tần suất: client nào gọi được backend cũng gửi lệnh được tới mọi thiết bị. Giữ backend ở loopback.
- Volume PostgreSQL đã có dữ liệu cần chạy migration 003 thủ công ([DATABASE.md](DATABASE.md#migration-003--lệnh-downlink)).

## SP3-BE-01 — 19/12/2026

Base: `8e09b1c` (`main`, đã gồm SP2-BE-01 và SP2-BE-02). Nhánh `feat/sp3-be01-webhook-alert`, nối tiếp SP3-BE-02. Working tree ban đầu sạch. Không có migration; không đổi schema.

Đã triển khai gửi cảnh báo Telegram/Email cho **sự kiện ngã mới**, gọi ngay sau Socket.io trong `emitFall` của `server.js` (bản tin trùng không gửi). `notifyFall` chỉ xếp hàng và trả về; gửi ở tick sau với hàng đợi 50 job, 2 job đồng thời, tối đa 3 lần gửi mỗi kênh, timeout 10 giây mỗi lần, backoff 1 s/4 s, tôn trọng Telegram 429 `retry_after`. Tin Telegram HTML có hai nút `[Đã hỗ trợ an toàn]`/`[Báo nhầm]` (`callback_data` `fg:s:{id}`/`fg:f:{id}`). Nút được đọc bằng long polling, chỉ nhận từ chat trong `TELEGRAM_CHAT_ID`, resolve bằng `resolveFallEvent` tách ra từ `eventController.js` (REST dùng chung), trả lời callback và sửa tin nhắn ghi người xử lý. `stop()` được chờ trong shutdown sau ingest, gửi nốt tối đa 3 giây rồi hủy. Chi tiết và giới hạn: [WEBHOOK_ALERTS.md](WEBHOOK_ALERTS.md).

File mới: `backend/services/webhookAlert.js`, `backend/services/alertMessage.js`, `backend/services/telegramClient.js`, `backend/test/alertMessage.test.js`, `backend/test/webhookAlert.test.js`, `docs/WEBHOOK_ALERTS.md`. `server.js` chỉ thêm phần nối dây (tạo service, `emitFall`, `start()`, `stop()`, tham số `webhookDeps` cho test, trả `webhookAlert`). `.env.example` thêm `SMTP_SECURE`, `ALERT_EMAIL_FROM` và chú thích.

Dependencies: **bỏ** `node-telegram-bot-api` 0.66 (kéo theo `request` với các advisory critical/moderate ở `form-data`, `tough-cookie`, `qs`, `uuid`). Telegram gọi Bot API trực tiếp bằng `fetch` của Node 22. `nodemailer` 6.10.1 → **10.6.7** để hết các advisory của nó. `npm audit` sau thay đổi còn 3 high (`engine.io`, `socket.io-adapter`, `ws` qua `socket.io`), có từ trước và ngoài phạm vi task này.

Môi trường: Linux (container), Node.js **22.23.5**, npm 10.9.9. PostgreSQL thật: container tạm `postgres:17-alpine` (17.12) trên `127.0.0.1:55434`, server `timezone=Asia/Ho_Chi_Minh`. Mật khẩu ngẫu nhiên, không ghi vào repo; container được xóa sau khi chạy. Không có `.env` trong checkout.

Đã chạy thực tế:

- `cd backend && npm ci && npm test`: **69/69 pass**, 0 fail/skip/cancel (47 test cũ + 6 `alertMessage.test.js` + 16 `webhookAlert.test.js`). Tất cả dùng Bot API (`fetch`) và SMTP transport giả, không gửi mạng:
  - định dạng tin nhắn, escape HTML cho Telegram/email và tên người bấm, giờ `Asia/Ho_Chi_Minh` qua ranh giới ngày, nhãn simulator, `callback_data` ≤ 64 byte và từ chối dữ liệu sai;
  - cấu hình: mỗi kênh tắt bằng đúng một cảnh báo chỉ nêu tên biến; token/chat ID/cổng sai; mặc định `SMTP_SECURE` và người gửi;
  - nội dung `sendMessage`/`sendMail`, `requireTLS`, đóng transport khi dừng; log không chứa token/mật khẩu;
  - retry: 502 → đúng 3 lần; 403 và SMTP `EAUTH` → 1 lần; timeout mỗi lần gửi; 429 `retry_after` có giới hạn;
  - `notifyFall` trả về đồng bộ, không gọi `fetch` trên stack của ingest, không ném lỗi; hàng đợi đầy thì bỏ job có log;
  - nối dây giống `server.js` qua `alertIngest` thật: alert mới + bản trùng → 2 ACK, 1 socket, 1 Telegram, 1 email; ingest xong < 100 ms trong khi Telegram/SMTP treo; `stop()` hủy job treo sau deadline;
  - `stop()` gửi nốt hàng đợi trước deadline, idempotent, từ chối alert sau khi dừng;
  - nút: an toàn, báo nhầm (resolve + log warn), bấm lần hai, chat lạ, thiếu `message`, dữ liệu sai, sự kiện không tồn tại, CSDL lỗi;
  - polling: offset được xác nhận, lỗi tạm thời được thử lại, 401 dừng hẳn, `stop()` cắt long poll ngay.
- `npm run test:alert-postgres`: **6/6 pass** trên cả hai trường hợp: database tạo từ schema trước SP2-BE-01 (`dcd888e`, 7 cột `fall_events`) rồi chạy migration 001 hai lần, và database tạo từ `schema.sql` hiện tại. Bài này dùng `startServer` thật, peer MQTT qua TCP và Bot API giả (`webhookDeps`), email tắt. Subtest mới: mỗi sự kiện mới đúng một `sendMessage` có `callback_data` đúng `id`; bản trùng không gửi; nút từ chat lạ không đổi CSDL; `[Báo nhầm]` đổi `is_resolved` thành `true` trong PostgreSQL; bấm lại trả "đã xử lý trước đó"; REST resolve sau đó trả `already_resolved: true`.
  - Độ trễ MQTT → Socket.io 30 alert: schema cũ trung bình 3,5 ms, p95 3,4 ms, tối đa 43,3 ms; schema mới trung bình 4,2 ms, p95 5,2 ms, tối đa 47 ms. Mức tối đa ~45 ms là một lần đơn lẻ; chạy cùng bài của `main` (không có webhook) trên cùng máy cũng có tối đa 46,9 ms và 42,8 ms, nên đây là đặc điểm môi trường, không phải do webhook.
- `npm run test:api-postgres`: **6/6 pass** (REST resolve sau khi tách `resolveFallEvent` vẫn cập nhật một lần, lần hai idempotent).
- `node --test test/heartbeat.integration.js`: **1/1 pass**, OFFLINE sau 19,814 giây.
- Smoke `node server.js` với PostgreSQL thật, không cấu hình Telegram/SMTP, MQTT trỏ tới cổng không có broker: hai dòng `[Webhook] ... disabled: missing ...`, `POST /api/events/999999/resolve` trả 404 `EVENT_NOT_FOUND`, SIGTERM tắt sạch (exit 0, 18 ms).
- Mutation (đã khôi phục cả ba):
  - cho ingest `await` việc gửi webhook: 6/16 test `webhookAlert.test.js` thất bại, trong đó test nối dây báo ingest mất 1002 ms;
  - phát `emitFall` cả cho bản trùng: test nối dây thất bại (2 tin Telegram);
  - bỏ kiểm tra chat ID của nút: test nút từ chat lạ thất bại.

Chưa chạy:

- **Gửi thật** tới Telegram Bot API và SMTP/Gmail (không có token/tài khoản; mọi test dùng giả lập). Chưa kiểm chứng Telegram hiển thị HTML/emoji/nút, việc sửa tin nhắn, giới hạn tốc độ thật, Gmail App Password, thư rơi vào spam.
- Long polling với Telegram thật (409 khi có webhook/tiến trình khác, mạng chập chờn).
- Mosquitto thật (`npm run test:mosquitto` và smoke ACL), TLS, ESP8266 thật qua Wi-Fi. Độ trễ từ alert tới lúc người thân nhận Telegram/email chưa đo.

Giới hạn còn lại:

- Chưa có GPS: tin nhắn ghi "chưa có vị trí".
- "Báo nhầm" lưu giống "Đã hỗ trợ an toàn" (`is_resolved = TRUE`); lý do chỉ có trong log và tin Telegram. Đề xuất migration sau: `resolution`, `resolved_at`, `resolved_by`.
- Hàng đợi chỉ trong bộ nhớ: backend tắt trước khi gửi thì không gửi bù. Timeout có thể gây gửi trùng.
- Mọi thành viên của nhóm Telegram đã cấu hình đều bấm được nút; dashboard chưa nhận socket event khi sự kiện được resolve từ Telegram.
- Nút không gửi `CANCEL_ALARM` xuống thiết bị (SP3-BE-02).

Không tự đánh dấu nghiệm thu reviewer hoặc hoàn thành Spiral 3.

## SP3-BE-01 gửi thật — 23/12/2026

Môi trường: `main` tại `4bdbf36`, Node.js 22, `docker compose` của dự án (Mosquitto 2.1.2 có mật khẩu/ACL, PostgreSQL đã có migration 001–005), `HEARTBEAT_ENABLED=true`. Bot Telegram riêng trong một nhóm thử, Gmail SMTP `smtp.gmail.com:587` STARTTLS với mật khẩu ứng dụng. Token, chat ID và mật khẩu chỉ nằm trong `.env`.

1. Kiểm tra đăng nhập SMTP bằng `transporter.verify()` trước khi gửi: đạt.
2. `npm start` ghi `[Webhook] Telegram alerts enabled for 1 chat(s)` và `[Webhook] Email alerts enabled via smtp.gmail.com:587`.
3. `npm run demo:device -- --fall --seconds 4` (tài khoản MQTT `esp32_001`, `source=simulator`) nhận `event_ack STORED`. Backend ghi `Stored and emitted ... in 48.1 ms`, `Telegram chat 1/1 sent for event #1`, `Email sent for event #1`.
4. Nhóm Telegram nhận một tin "CẢNH BÁO NGÃ (MÔ PHỎNG)" với thiết bị, giờ Việt Nam, 3.40 g, pitch 68.0°, nguồn mô phỏng, mã sự kiện, và hai nút **Đã hỗ trợ an toàn** / **Báo nhầm**. Hộp thư đến nhận email HTML cùng nội dung (không vào Spam).
5. Bấm **Đã hỗ trợ an toàn**: backend ghi `Event #1 resolved as safe via Telegram`, tin được sửa thành "✅ Đã hỗ trợ an toàn — <tên người bấm>, <giờ>" và bỏ nút. `GET /api/events` trả sự kiện #1 với `source: simulator`, `is_resolved: true`.

Sau đó backend ghi một lần `Telegram polling failed (1x): ... UND_ERR_CONNECT_TIMEOUT; retrying` do mạng, rồi tự thử lại; không ảnh hưởng kết quả. Lượt thử dùng alert mô phỏng nên không tính vào KPI phần cứng. Ảnh chụp tin Telegram và email được nhóm lưu cho báo cáo, không đưa vào repo vì có địa chỉ email cá nhân.

## SP4-BE-01 (chuẩn bị) — 19/12/2026

**Chưa thực hiện bất kỳ phép đo độ trễ đầu cuối thật nào.** Phần cứng (mốc A0/A1) và dashboard (mốc C) chưa sẵn sàng. `docs/LATENCY_TEST_RESULTS.xlsx` **không bị sửa**. Lượt này chỉ chuẩn bị công cụ và tài liệu.

Base: `main` (`8e09b1c`). Nhánh `feat/sp4-be01-latency-tooling`, nối tiếp SP3-BE-01 và SP3-BE-02.

Đã thêm:

- Postman collection v2.1 [`postman/FallGuard.postman_collection.json`](postman/FallGuard.postman_collection.json) và environment chỉ có `baseUrl`.
  - Có 11 request cho 4 endpoint trên `main`, gồm các ca lỗi 400/404, response mẫu và test script.
  - Thư mục SP3-BE-02 có 6 request lệnh downlink.
  - Backend chưa có endpoint health.
- Mốc B opt-in [`backend/services/latencyLog.js`](../backend/services/latencyLog.js):
  - `LATENCY_LOG=1` ghi JSONL các mốc `B`, `D`, `B_emit` với `event_id`, `device_id`, `source`, `t_ms` (epoch ms) và `mono_ms`;
  - `LATENCY_LOG_FILE` ghi ra tệp;
  - `alertIngest.js` thêm 3 lời gọi `latency.mark`, mặc định no-op; `server.js` chỉ đổi 4 dòng (3 thêm, 1 sửa).
- [`backend/scripts/latency_report.js`](../backend/scripts/latency_report.js) (`npm run latency:report`):
  - ghép log A0/A1, B, C theo `event_id`;
  - tính n/mean/p50/p95/max cho A1→B, B→C, A1→C, A0→C, A0→A1, B→B_emit;
  - báo thiếu mốc và lưu ý đồng hồ;
  - xuất CSV.

  Dữ liệu mẫu trong `backend/test/fixtures/latency/` là **tổng hợp (synthetic)**.
- Tài liệu [LATENCY_TOOLING.md](LATENCY_TOOLING.md), liên kết từ [LATENCY_TEST_PLAN.md](LATENCY_TEST_PLAN.md) và mục Postman trong [API_DOCUMENTATION.md](API_DOCUMENTATION.md).

Môi trường: container Linux, Node.js **22.23.5**. PostgreSQL **16** cài sẵn trong container (không phải 17 như Compose), cluster tạm trên `127.0.0.1:55433` với `timezone=Asia/Ho_Chi_Minh`, nạp `database/schema.sql` hiện tại. Mật khẩu ngẫu nhiên, không ghi vào repo; cluster được xóa sau khi chạy.

Đã chạy thực tế:

- `npm ci` rồi `npm test`: **61/61 pass**, gồm 47 test cũ, 6 test mới `latencyLog.test.js` và 8 test mới `latencyReport.test.js`.
  - `latencyLog.test.js` kiểm tra:
    - tắt mặc định thì không ghi gì và không mở tệp;
    - định dạng dòng console và tệp;
    - thứ tự B → D → emit → B_emit, và B dùng đúng thời điểm `received_at`;
    - alert trùng thì không có B_emit;
    - payload sai hoặc retained thì không ghi mốc.
  - `latencyReport.test.js` kiểm tra:
    - percentile nearest-rank;
    - ghép theo `event_id`, lấy mốc sớm nhất và hiệu chỉnh offset;
    - không trộn `mono_ms` giữa hai máy hoặc khác `boot_id`;
    - cờ khoảng âm;
    - lọc `source`;
    - CSV và CLI.
- `node -e` parse cả hai tệp Postman: OK.
- `npx -y newman@6` (6.2.3), thư mục Devices + Events: **11 request, 22 assertion, 0 fail**.
  - Server tạm dùng `createApiRouter` thật của `main` với **CSDL giả lập trong bộ nhớ**, không phải PostgreSQL.
- Thư mục SP3-BE-02: **6 request, 12 assertion, 0 fail**.
  - Chạy với router của SP3-BE-02 (worktree tạm, đã xóa), CSDL giả lập và command service giả lập; không có MQTT broker.
- `node --test test/alert.integration.js` trên PostgreSQL 16 tạm: **5/5 pass** cả hai lần.
  - Không đặt `LATENCY_LOG`: không có dòng `[Latency]` nào.
  - `LATENCY_LOG=1` + `LATENCY_LOG_FILE`: 100 dòng JSONL gồm 34 B, 34 D (2 dòng `duplicate`) và 32 B_emit, khớp với các alert hợp lệ, alert trùng và alert retained/sai của bài test.
- `latency_report.js` đọc được tệp trên: 32 sự kiện, tất cả được báo thiếu A0/A1/C như mong đợi.
  - Đây chỉ là kiểm tra công cụ trên loopback với peer MQTT giả lập. **Không phải số liệu độ trễ đầu cuối và không được dùng làm kết quả.**

Chạy lại sau khi nối tiếp SP3-BE-02 và SP3-BE-01, Node 22.23.4, PostgreSQL 17 (`postgres:17-alpine`, container tạm đã xóa):

- `npm test`: **104/104 pass**.
- `alert.integration.js` **6/6** cả khi tắt và bật `LATENCY_LOG=1`. Tệp log có 100 dòng: B=34, D=34, B_emit=32, giống lần chạy trên PostgreSQL 16.
- `command.integration.js` 6/6, `api.integration.js` 6/6, `heartbeat.integration.js` 1/1.
- `npx -y newman@6`, **toàn bộ collection: 17 request, 34 assertion, 0 fail**.
  - Chạy với `server.js` thật, PostgreSQL 17 (seed 1 thiết bị `esp32_001`, 1 telemetry, 1 sự kiện ngày 2026-12-18) và Mosquitto 2.1.2 thật trong container tạm.
  - Broker cho phép anonymous, không có ACL hay TLS.
  - Thư mục Events resolve sự kiện lần đầu rồi mới kiểm tra `already_resolved`, nên mỗi lần chạy lại cần seed sự kiện chưa xử lý.

Chưa chạy:

- Mosquitto với ACL/TLS của dự án khi chạy Postman;
- ESP thật, dashboard thật;
- đo 30 lần A1→C, A0→C;
- đo sai số đồng hồ.

Việc còn lại cho phép đo thật:

- Tiến (firmware): in mốc A0/A1 theo định dạng trong [LATENCY_TOOLING.md](LATENCY_TOOLING.md#mốc-a0a1--firmware-tiến), có `event_id` của alert, `t_ms` sau NTP và `millis()`. Lưu log Serial và offset đồng hồ.
- Đăng (dashboard): ghi mốc C sau khi modal hiển thị, theo đoạn mã đề xuất. Xuất JSONL và offset đồng hồ máy trình duyệt.
- Chính (backend): chạy backend với `LATENCY_LOG=1`, đo offset đồng hồ máy chủ, chạy report với `--source hardware` sau ít nhất 30 lần online, rồi dán `events.csv`/`summary.csv` vào xlsx.

Không tự đánh dấu hoàn thành SP4-BE-01.

## Telemetry realtime và simulator API — 19/12/2026

Base: `main` (`1156338`, đã gồm SP3-BE-01/02, SP4-BE-01 chuẩn bị và SP2–SP4 frontend của Đăng). Nhánh `feat/sp3-be-telemetry-simulator`. Bổ sung phần backend mà dashboard đã chờ theo `frontend/README.md`: `TELEMETRY_UPDATE` và `POST /api/simulator/runs`.

Đã triển khai:

- `backend/services/telemetryIngest.js`: nhận `telemetry`, kiểm tra payload (device khớp topic, `ax`/`ay`/`az` −64…64, `svm` 0…64, `pitch` tùy chọn), bỏ bản tin retained. Phát `TELEMETRY_UPDATE` **trước**, rồi ghi `telemetry_logs` (tạo dòng `devices` nếu chưa có); tối đa 100 lần ghi đồng thời. Không có CSDL thì vẫn phát.
- `socketService.emitTelemetry`: phát volatile tới phòng `device:{id}`.
- `backend/controllers/simulatorController.js` + route `POST /api/simulator/runs`: kiểm tra lượt, chỉ lưu các trường mẫu đã biết vào `simulator_runs`, chống trùng theo `run_id` (201 mới, 200 gửi lại, 409 nếu `run_id` thuộc thiết bị khác). Biên nhận ở cấp ngoài cùng đúng như `VirtualSimulator.jsx` đọc.
- [Migration 004](../database/migrations/004_simulator_runs.sql): bảng `simulator_runs`, không khóa ngoại tới `devices`; `schema.sql` cập nhật tương ứng, **cần Nam review**. Đánh số 004 vì 002 thuộc nhánh `feat/sp3-nam-event-storage`, 003 là lệnh downlink.
- `backend/scripts/demo_device.js` (`npm run demo:device -- --fall`): đăng nhập MQTT bằng tài khoản thiết bị thử, gửi status, telemetry, rồi một alert `source=simulator` và chờ `event_ack`.
- Postman: thư mục **Simulator** (2 request).

Kết quả (Node 22.23.4, PostgreSQL 17 `postgres:17-alpine` và Mosquitto 2.1.2 trong container tạm, đã xóa):

- `npm test`: **122/122 pass** (thêm 18 test: `telemetryIngest`, `simulatorApi`, `demoDevice`, 1 test socket).
- `npm run test:telemetry-postgres`: **4/4** trên schema của `main` + migration 001/003/004 chạy hai lần, và **4/4** trên `schema.sql` mới.
- Chạy lại `alert` 6/6, `command` 6/6, `api` 6/6, `heartbeat` 1/1 trên PostgreSQL 17.
- newman thư mục Simulator với `server.js` thật + PostgreSQL 17: 2 request, 4 assertion, 0 fail.
- Smoke đầu-cuối với Mosquitto thật có `password_file` và `broker/acl.conf` của dự án, `server.js` (`HEARTBEAT_ENABLED=true`), client Socket.io join `esp32_001`, `npm run demo:device -- --fall --seconds 6` đăng nhập bằng `esp32_001`:
  - `POST /api/simulator/runs` lần 1: 201 `duplicate:false`; gửi lại: 200 `duplicate:true`; `simulator_runs` có 1 dòng 30 mẫu.
  - Client nhận **6** `TELEMETRY_UPDATE` (3 mẫu thường + 3 mẫu hình dạng ngã) và **1** `EMERGENCY_FALL_DETECTED` (`source: "simulator"`, `svm_peak: 3.4`); script nhận `event_ack` STORED.
  - CSDL: 6 dòng `telemetry_logs`, 1 dòng `fall_events` `source=simulator`, thiết bị `ONLINE`; `GET /api/devices/esp32_001/telemetry` trả 6 dòng.
  - Biến Telegram/SMTP để trống: không gửi thông báo thật.

Chưa kiểm chứng / giới hạn:

- Chưa chạy với dashboard thật trên trình duyệt; client Socket.io trong smoke dùng đúng hợp đồng `device:join`/`TELEMETRY_UPDATE` mà `useSocket.js` dùng.
- Firmware chưa gửi `telemetry`; hợp đồng payload mới được định nghĩa ở [MQTT_TOPICS_SPEC.md](MQTT_TOPICS_SPEC.md#telemetry), cần Tiến xác nhận.
- `simulator_runs` chỉ lưu, chưa có API đọc lại; lượt mô phỏng không kích hoạt cảnh báo. Demo luồng cảnh báo dùng `demo:device`.
- Chưa có chính sách xóa telemetry cũ (khoảng 43.200 dòng/ngày/thiết bị); chỉ mục `(device_id, created_at)` nằm trong migration của Nam.
- Không có xác thực: mọi client tới được backend đều gửi được lượt mô phỏng và đọc telemetry mọi thiết bị. Giữ backend ở loopback.
## Vá phụ thuộc backend — 21/12/2026

`npm audit fix` (không `--force`) trong `backend/`: `engine.io` 6.6.11 → 6.6.13, `socket.io-adapter` 2.5.8 → 2.5.9, `ws` 8.21.3 → 8.23.3 (dùng chung cho `socket.io`, `socket.io-client` và `mqtt`). `socket.io` giữ 4.8.4, `package.json` không đổi. Hết 3 advisory high (GHSA-v775-f652-7rv6, GHSA-c8pq-854x-25q2, GHSA-37g9-w4hg-h9qr) ghi ở mục SP3-BE-01; `npm audit` báo 0 lỗ hổng.

Node.js 22: `npm test` **126/126**, gồm các ca Socket.io chạy client thật qua HTTP.

Frontend còn advisory của `esbuild` qua `vite` ≤ 6.4.5 (chỉ ảnh hưởng dev server). Bản vá cần nâng Vite lên major mới, để nhóm frontend quyết định.

## Sửa `POST /api/simulator/alerts` — 23/12/2026

Route mới (PR #26) gọi thẳng `alertIngest.submit` qua HTTP. Thử với ingest thật trước khi sửa:

| Đầu vào | Trước | Sau |
|---|---|---|
| `device_id: "esp32_001/#"` hoặc có dấu cách | 202, lưu vào `devices`, publish `event_ack` lên topic chứa `#` | 400 `INVALID_SIMULATOR_ALERT`, không ghi CSDL, không publish |
| CSDL lỗi khi lưu | 400 `INVALID_SIMULATOR_ALERT` | 503 `ALERT_INGEST_UNAVAILABLE` |
| Gửi lúc backend đang dừng | Request treo, 1 unhandled rejection | 503 `ALERT_INGEST_UNAVAILABLE` |

`parseAlert` kiểm tra `device_id` theo quy tắc ID của topic, nên MQTT không đổi hành vi (topic regex đã chặn từ trước). Ba test mới fail trên code cũ và đạt sau khi sửa. Node.js 22: `npm test` **130/130**. Frontend (`VirtualSimulator.jsx`) coi mọi status không 2xx là lỗi và giữ lượt trong hàng đợi, nên tương thích với 503.
