# Tiệm Digital

Web bán tài khoản và key bản quyền số. Khách trả bằng số dư ví hoặc chuyển khoản VietQR; hệ thống giao hàng từ kho riêng, tự mua từ nhà cung cấp (NCC) hoặc chờ admin giao tay.

Web đang chạy: <https://tiemdigital.pages.dev>

## Tài liệu

| Tài liệu | Dùng khi |
| --- | --- |
| [Thiết kế hệ thống](docs/specs/2026-12-26-tiem-digital-v2-design.md) | Cần hiểu kiến trúc, luồng mua hàng, thanh toán, NCC, bảo hành, cơ sở dữ liệu |
| [API](docs/api.md) | Gọi hoặc sửa một endpoint |
| [Vận hành](docs/van-hanh.md) | Cài secret, deploy, đổi database, đọc cảnh báo, xử lý sự cố |
| [Quy tắc dự án](AGENTS.md) | Trước khi commit, push, deploy |
| [Kế hoạch ban đầu](docs/ke-hoach-trien-khai-tiem-digital.md) | Tra lại lý do các quyết định và việc pháp lý; phần kỹ thuật đã được thay thế |

## Công nghệ

- **Giao diện:** React 19, Vite 8, Tailwind CSS 4, chạy trên Cloudflare Pages.
- **API:** Hono 5 và Zod 4 trên Cloudflare Workers.
- **Dữ liệu:** Cloudflare D1 (SQLite) và KV (ảnh ticket, logo).
- **Kiểm thử:** Vitest, chạy với D1 giả lập bằng `node:sqlite`.

Tài khoản, mật khẩu và việc đọc tiền chuyển khoản không nằm ở repo này. Chúng thuộc **trung tâm chung** (hub) tại `/id`, mã nguồn ở `apps/hub` của repo TiemDigitalFlow.

## Chạy trên máy

Cần Node.js 22.13 trở lên, vì test dùng `node:sqlite`.

1. Cài thư viện và tạo file biến môi trường:

   ```powershell
   npm ci
   Copy-Item .dev.vars.example .dev.vars
   ```

2. Điền `.dev.vars`. `DELIVERY_KEY` phải từ 16 ký tự. `HUB_SECRET` chỉ cần khi muốn đăng nhập.

3. Tạo database local, nạp dữ liệu mẫu và build giao diện lần đầu (Worker phục vụ thư mục `dist/`):

   ```powershell
   npm run db:init:local
   npm run db:seed:local
   npm run build
   ```

4. Mở hai cửa sổ terminal, mỗi cửa sổ chạy một lệnh:

   ```powershell
   npm run dev:worker
   ```

   ```powershell
   npm run dev
   ```

Giao diện ở <http://localhost:5173>, tự chuyển `/api` sang Worker ở cổng 8787.

Biến môi trường frontend tùy chọn: `VITE_FLOW_URL` (mặc định `https://tiemdigitalflow.pages.dev/`) và `VITE_TELEGRAM_BOT_URL` (tùy chọn dự phòng khi API `/api/catalog/support` chưa có bot) dùng cho menu hệ sinh thái cạnh logo.

Xem danh mục thì không cần gì thêm. Muốn đăng nhập, đặt hàng hoặc vào `/admin` thì phải chạy hub ở `http://localhost:8790/id` với `SHOP_SECRET` trùng `HUB_SECRET`; tài khoản có quyền `admin` ở hub sẽ là admin ở đây.

## Lệnh

| Lệnh | Việc làm |
| --- | --- |
| `npm run dev` | Giao diện Vite, cổng 5173 |
| `npm run dev:worker` | Worker API local, cổng 8787 |
| `npm run typecheck` | Kiểm tra kiểu cho giao diện, Worker và file cấu hình |
| `npm test` | Chạy toàn bộ test |
| `npm run build` | Build giao diện vào `dist/` |
| `npm run db:init:local` | Tạo bảng trong D1 local |
| `npm run db:seed:local` | Nạp dữ liệu mẫu vào D1 local |
| `npm run deploy -- --env=production` | Kiểm tra cấu hình, build rồi deploy Worker |

Push lên `main` thì Cloudflare Pages tự deploy giao diện. Worker phải deploy bằng lệnh riêng. Xem [Vận hành](docs/van-hanh.md#deploy).

## Cấu trúc thư mục

```text
functions/          Pages Functions: chuyển /api/* sang Worker, /id/* sang hub
public/             Logo và icon
scripts/            deploy.mjs, import-gumtool-suppliers.mjs
src/                Giao diện React
  components/       Thành phần dùng chung
  lib/              Gọi API, đăng nhập, router, giao diện sáng/tối, định dạng
  pages/            Trang khách hàng
  pages/admin/      Trang quản trị
tests/              Test Vitest; helpers/ chứa D1, KV và hub giả lập
workers/            API
  db/               schema.sql, seed.sql, các file đổi database
  lib/              Hàm dùng chung: mã hóa, giá, bảo hành, hub, cài đặt, đăng nhập
  routes/           Endpoint cho khách; admin/ cho quản trị
  services/         Nghiệp vụ: đơn, ví, thanh toán, NCC, ticket, thông báo
  suppliers/        Registry và 21 adapter NCC
  cron.ts           Việc chạy theo lịch
  index.ts          Điểm vào của Worker
wrangler.jsonc          Cấu hình Pages
wrangler.worker.jsonc   Cấu hình Worker
```

Thư mục `apps/backend` có thể còn trên máy là phần sót lại của bản cũ. Nó không nằm trong Git và không được dùng.
