# Cài đặt plugin OpenCode AutoPilot

Hướng dẫn cài đặt plugin `opencode-autopilot` vào OpenCode 1.19.5+.

## 1. Yêu cầu hệ thống

- **OpenCode** 1.19.5+ (kiểm tra: `opencode --version`)
- **Node.js** 20+ (kiểm tra: `node --version`)
- **Windows 11** (môi trường mục tiêu của dự án)

## 2. Build plugin (nếu bạn tự build từ source)

Trong thư mục dự án `OpenCode-AutoPilot`:

```powershell
npm install
npm run build
```

Kết quả: thư mục `dist/` được sinh ra, bao gồm `dist/plugin/index.js` (plugin entry point).

## 3. Tạo plugin shim cho OpenCode

OpenCode tự động load plugin từ thư mục `.opencode/plugin/` trong thư mục dự án của bạn (hoặc global config).

Tạo file `.opencode/plugin/autopilot.mjs` tại **thư mục dự án bạn muốn dùng AutoPilot**:

```mjs
import { AutoPilotPlugin } from '<ĐƯỜNG_DẪN_TẾN>/dist/plugin/index.js';

export default AutoPilotPlugin;
```

Thay `<ĐƯỜNG_DẪN_TẾN>` bằng đường dẫn tuyệt đối đến thư mục `OpenCode-AutoPilot` trên máy bạn, ví dụ:

```mjs
import { AutoPilotPlugin } from 'H:/OpenCode-AutoPilot/dist/plugin/index.js';

export default AutoPilotPlugin;
```

> Lưu ý: Đường dẫn phải là **tuyệt đối** nếu `dist/` nằm ngoài dự án bạn đang làm việc. Nếu bạn copy `dist/` vào dự án mục tiêu, có thể dùng đường dẫn tương đối; trong chính repo này, shim `.opencode/plugin/autopilot.mjs` dùng `../../dist/plugin/index.js`.

### Ví dụ tạo tự động (PowerShell)

```powershell
# Tạo thư mục plugin
New-Item -ItemType Directory -Force -Path "$PWD\.opencode\plugin"

# Tạo file shim (thay đường dẫn H:/OpenCode-AutoPilot bằng đường dẫn thực tế của bạn)
@"
import { AutoPilotPlugin } from 'H:/OpenCode-AutoPilot/dist/plugin/index.js';

export default AutoPilotPlugin;
"@ | Out-File -FilePath "$PWD\.opencode\plugin\autopilot.mjs" -Encoding utf8
```

## 4. Cấu hình biến môi trường (tùy chọn)

Tạo file `.env` tại thư mục dự án (không commit file này):

```ini
# Bật ghi log chi tiết (khuyên dùng khi debug)
AUTOPILOT_LOG_LEVEL=info

# Tự động tiếp tục sau fallback (CHỈ bật nếu turn KHÔNG có tool parts)
AUTOPILOT_AUTO_CONTINUE=false

# Bật/tắt goal tracking (mặc định bật)
AUTOPILOT_TRACK_GOALS=true

# Tắt hoàn toàn AutoPilot (nếu cần)
AUTOPILOT_DISABLED=false

# Chỉ chạy test live khi bạn đã được phép (AUTHORIZED_TEST=true)
AUTHORIZED_TEST=false
```

## 5. Kích hoạt plugin trong OpenCode

Mở dự án của bạn bằng OpenCode. Plugin sẽ được tự động load khi phiên bắt đầu.

Kiểm tra plugin đã load bằng cách xem log OpenCode (stderr hoặc `--print-logs --log-level INFO`):

```powershell
opencode run --format json --print-logs --log-level INFO -m opencode/deepseek-v4.1-flash-free "Xin chào, AutoPilot đã sẵn sàng chưa?"
```

Tìm trong stderr log dòng:

```
message="AutoPilot plugin loaded"
```

## 6. Xác minh plugin hoạt động

Plugin phản ứng với các sự kiện sau:

| Sự kiện | Hành vi |
|---|---|
| `chat.message` | Tạo task `in_progress` từ prompt của user |
| `session.idle` | Hoàn thành task, ghi lại assistant evidence |
| `session.error` | Phân loại lỗi, tạo checkpoint, thực hiện fallback nếu cần |

Khi xảy ra lỗi mô hình (ví dụ quota hết, model không tìm thấy), AutoPilot sẽ:

1. Ghi checkpoint trạng thái task
2. Thông báo qua TUI toast
3. Thử fallback sang model FREE khác (nếu `autoContinue` bật và turn không có tool parts)
4. Hoặc pause và chờ người dùng can thiệp

## 7. Cấu hình nâng cao (tùy chọn)

Bạn có thể truyền options vào plugin thông qua OpenCode plugin config (nếu OpenCode hỗ trợ) hoặc chỉnh sửa biến môi trường:

```ini
AUTOPILOT_AUTO_CONTINUE=true   # Tự động tiếp tục sau fallback (chỉ khuyến khích khi không có tool parts)
AUTOPILOT_TRACK_GOALS=true     # Bật theo dõi mục tiêu (mặc định true)
AUTOPILOT_DISABLED=false       # Đặt true để tắt plugin
```

## 8. Gỡ cài đặt / Tắt plugin

- **Tạm thời tắt:** Đặt `AUTOPILOT_DISABLED=true` trong `.env` hoặc xóa file `.opencode/plugin/autopilot.mjs`.
- **Gỡ hoàn toàn:** Xóa file shim và thư mục `.opencode-autopilot/` (chứa checkpoint, `runtime-state.json`, usage history).

## 9. Troubleshooting

| Vấn đề | Cách xử lý |
|---|---|
| Plugin không load | Kiểm tra đường dẫn import trong `autopilot.mjs` phải chính xác và file `dist/plugin/index.js` tồn tại. |
| Stderr không có dòng "AutoPilot plugin loaded" | Chạy OpenCode với `--print-logs --log-level INFO` để xem chi tiết. |
| Fallback không xảy ra | Kiểm tra `AUTOPILOT_AUTO_CONTINUE` và xem turn có tool parts hay không (nếu có, auto-continue bị từ chối theo chính sách bảo mật). |
| Lỗi credential bị rò rãi | AutoPilot tự động redact credential-shaped text trong log và usage notes. Không ghi log thô. |

## 10. Lưu ý bảo mật

- Plugin **chỉ sử dụng model FREE** (không bao giờ auto-chọn model trả phí).
- Không ghi credentials vào log hay usage history.
- Không ghi đè cấu hình người dùng mà không có bản sao lưu.
- Plugin **không sửa đổi mã nguồn OpenCode**.
- Khi discovery chạy, adapter gọi CLI `opencode models` và hai endpoint metadata công khai (OpenCode Zen `https://opencode.ai/inference/v1/models`, OpenRouter `https://openrouter.ai/api/v1/models`) **không kèm credential**. Nếu metadata không truy cập được, model bị xếp `INELIGIBLE_UNKNOWN` và không được tự động chọn.

---

Nếu gặp vấn đề, hãy kiểm tra `docs/audits/` trong kho `OpenCode-AutoPilot` để xem evidence live verification đã thu được.
