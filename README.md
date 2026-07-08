# Cookie-Editor Android CDP

Tool local trên PC để quản lý cookie của Chrome hoặc browser Chromium thông qua Chrome DevTools Protocol (CDP). Dự án hiện có cả GUI chạy trên trình duyệt PC và CLI chạy trong terminal.

## Tính năng chính

- Kết nối tới Chrome Android qua ADB forward `chrome_devtools_remote`.
- Kết nối tới Chrome/Brave desktop khi browser được mở với `--remote-debugging-port`.
- List cookie theo domain, có tùy chọn hiện hoặc ẩn value.
- Import cookie từ Cookie header, Cookie-Editor JSON hoặc Netscape cookie file.
- Export cookie ra JSON, Header String hoặc Netscape.
- Thêm cookie thủ công.
- Xóa một cookie đã chọn hoặc xóa toàn bộ cookie trong phạm vi filter.
- GUI local tại `127.0.0.1`, không cần backend ngoài.

## Yêu cầu

- Node.js 22 trở lên. Code dùng `fetch` và `WebSocket` toàn cục của Node.
- ADB nếu thao tác với Android.
- Android đã bật USB debugging và máy tính đã nhận device qua `adb devices`.
- Chrome Android hoặc browser Chromium đang mở tab thuộc domain cần thao tác.

Dự án hiện không dùng dependency ngoài, nên `npm install` không bắt buộc nếu chỉ chạy trực tiếp bằng Node.

## Chạy GUI

```bash
npm run gui
```

Hoặc:

```bash
npm start
```

Sau đó mở:

```text
http://127.0.0.1:3000
```

Luồng dùng với Android:

1. Cắm điện thoại và kiểm tra:

```bash
adb devices
```

2. Mở Chrome Android và vào tab của domain cần thao tác, ví dụ `x.com`.
3. Mở GUI trên PC.
4. Bấm `Load devices` nếu danh sách device chưa hiện.
5. Chọn device, giữ CDP port mặc định `9222` hoặc đổi nếu cần.
6. Bấm `ADB forward`.
7. Nhập `Domain`, `URL`, `Path`.
8. Bấm `List cookies`, `Import`, `Export`, `Add cookie`, `Delete selected` hoặc `Delete all` theo nhu cầu.

Các checkbox trong GUI:

- `Include all domains`: bỏ filter domain, dùng khi muốn xem toàn bộ cookie browser trả về.
- `Show cookie values`: hiện value thật trong bảng. Mặc định value bị ẩn để giảm rủi ro lộ cookie.

## Chạy CLI

CLI entrypoint:

```bash
node import-cookie-header-android.js help
```

Có thể chạy qua npm:

```bash
npm run cli -- help
```

### Import cookie

Mặc định nếu truyền file mà không ghi command, CLI sẽ chạy import.

```bash
node import-cookie-header-android.js cookies.txt --domain x.com
```

Tương đương:

```bash
node import-cookie-header-android.js import cookies.txt --domain x.com
```

Chỉ parse thử, chưa ghi vào browser:

```bash
node import-cookie-header-android.js import cookies.txt --domain x.com --dry-run
```

Chọn format rõ ràng:

```bash
node import-cookie-header-android.js import cookies.json --domain x.com --format json
node import-cookie-header-android.js import cookies.txt --domain x.com --format header
node import-cookie-header-android.js import cookies-netscape.txt --domain x.com --format netscape
```

### Export cookie

```bash
node import-cookie-header-android.js export --domain x.com --format json --output cookies.json
node import-cookie-header-android.js export --domain x.com --format header --output cookies.txt
node import-cookie-header-android.js export --domain x.com --format netscape --output cookies-netscape.txt
```

Nếu không truyền `--output`, kết quả sẽ in ra stdout.

### List cookie

```bash
node import-cookie-header-android.js list --domain x.com
```

Hiện value thật:

```bash
node import-cookie-header-android.js list --domain x.com --show-values
```

List toàn bộ domain:

```bash
node import-cookie-header-android.js list --domain x.com --all-domains
```

### Add cookie

```bash
node import-cookie-header-android.js add --name SID --value abc --domain x.com --path / --secure --http-only
```

Tùy chọn thường dùng:

- `--same-site None|Lax|Strict`
- `--expires 1893456000`
- `--session`
- `--host-only`
- `--no-secure`
- `--no-http-only`
- `--dry-run`

### Delete cookie

Xóa cookie theo tên trong domain đang filter:

```bash
node import-cookie-header-android.js delete --name SID --domain x.com
```

Xóa toàn bộ cookie trong phạm vi filter cần xác nhận bằng `--yes`:

```bash
node import-cookie-header-android.js delete-all --domain x.com --yes
```

Preview số cookie sẽ bị xóa:

```bash
node import-cookie-header-android.js delete-all --domain x.com --dry-run
```

### Mở GUI từ CLI

```bash
node import-cookie-header-android.js gui
```

Đổi port GUI:

```bash
node import-cookie-header-android.js gui --listen-port 3001
```

## Kết nối CDP

Mặc định CLI và GUI dùng:

- Host: `127.0.0.1`
- Port: `9222`
- Domain: `x.com`
- Path: `/`

### Android qua ADB

GUI có nút `ADB forward`. Nếu muốn chạy thủ công:

```bash
adb -s DEVICE_ID forward tcp:9222 localabstract:chrome_devtools_remote
```

Sau đó dùng GUI hoặc CLI với `--host 127.0.0.1 --port 9222`.

### Chrome hoặc Brave desktop

Mở browser với remote debugging port, ví dụ:

```bash
chrome --remote-debugging-port=9222
```

Sau đó chạy GUI hoặc CLI như bình thường.

## Format hỗ trợ

### Header String

```text
name=value; name2=value2
```

Có thể dán cả dòng bắt đầu bằng `Cookie:`.

### Cookie-Editor JSON

```json
[
  {
    "domain": "x.com",
    "name": "SID",
    "value": "abc",
    "path": "/",
    "secure": true,
    "httpOnly": true,
    "sameSite": "no_restriction",
    "session": true
  }
]
```

### Netscape

```text
# Netscape HTTP Cookie File
.x.com	TRUE	/	TRUE	1893456000	SID	abc
```

Khi import với `--format auto`, tool sẽ thử JSON, Netscape, rồi Header String.

## Cấu trúc project

```text
import-cookie-header-android.js  CLI entrypoint
server.js                        HTTP server cho GUI và API local
lib/adb.js                       Helper gọi adb devices và adb forward
lib/cdp-client.js                Client CDP dùng fetch và WebSocket của Node
lib/cli-commands.js              Xử lý lệnh CLI
lib/cookie-formats.js            Parse, format, filter và mask cookie
public/index.html                Giao diện GUI
public/app.js                    Logic GUI phía browser
public/style.css                 CSS cho GUI
```

## Kiểm tra syntax

```bash
npm run check
```

Lệnh này chạy `node --check` cho các file JavaScript chính.

## Lưu ý bảo mật

Cookie là dữ liệu nhạy cảm. Không commit file export cookie vào git. Repo đã ignore các file như `cookies.txt`, `cookies*.txt`, `cookies*.json`, `*.cookies`, `*.cookie`, `*.netscape`.

Nên export backup trước khi import, add hoặc delete cookie. Lệnh `delete-all` trong CLI bắt buộc có `--yes`; GUI cũng hỏi xác nhận trước khi xóa hàng loạt.
