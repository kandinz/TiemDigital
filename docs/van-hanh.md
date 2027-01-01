# Vận hành Tiệm Digital

Cách cài đặt, deploy, đổi database và xử lý sự cố. Kiến trúc nằm ở [Thiết kế hệ thống](specs/2026-12-26-tiem-digital-v2-design.md).

## Các phần đang chạy

| Phần | Tên trên Cloudflare | Cấu hình |
| --- | --- | --- |
| Giao diện | Pages `tiemdigital` | `wrangler.jsonc` |
| API và cron | Worker `tiemdigital-v2-production` | `wrangler.worker.jsonc`, mục `env.production` |
| Database | D1 `tiemdigital-v2-production` | binding `DB` |
| Ảnh ticket và logo | KV | binding `TICKET_MEDIA` |
| Tài khoản và thanh toán | Worker `tiemdigital-hub` | repo TiemDigitalFlow, `apps/hub` |

Trình duyệt chỉ gọi `tiemdigital.pages.dev`. Pages chuyển `/api/*` sang Worker và `/id/*` sang hub qua service binding, nên cả ba dùng chung một tên miền.

Mục `env.staging` trong `wrangler.worker.jsonc` mới là khung: tên miền và ID đều là giá trị mẫu. `scripts/deploy.mjs` sẽ từ chối deploy staging cho tới khi điền giá trị thật.

## Biến môi trường và secret

### Secret của Worker

| Tên | Bắt buộc | Dùng cho |
| --- | --- | --- |
| `DELIVERY_KEY` | Có, từ 16 ký tự | Mã hóa hàng đã giao, kho, API key NCC, token bot Telegram |
| `HUB_SECRET` | Có, từ 32 ký tự | Gọi hub và kiểm tra chữ ký báo tiền; trùng `SHOP_SECRET` của hub |
| `TELEGRAM_BOT_TOKEN` | Không | Dự phòng khi chưa nhập bot trong trang Cài đặt |
| `TELEGRAM_ADMIN_CHAT_ID` | Không | Dự phòng khi chưa nhập Chat ID trong trang Cài đặt |
| `TELEGRAM_WEBHOOK_SECRET` | Không | Secret xác thực webhook nút duyệt Telegram; bỏ trống sẽ tự suy dẫn HMAC từ `DELIVERY_KEY` |

Đặt hoặc đổi một secret:

```powershell
npx wrangler secret put HUB_SECRET --config wrangler.worker.jsonc --env production
```

> ⚠️ Không đổi `DELIVERY_KEY` khi đã có dữ liệu. Đổi khóa thì kho hàng, hàng đã giao và API key NCC cũ không giải mã được nữa, và chưa có công cụ mã hóa lại. Giữ một bản sao của khóa ở nơi khác máy đang dùng.

### Biến thường

`ENVIRONMENT`, `APP_ORIGIN` và `HUB_URL` nằm trong `wrangler.worker.jsonc`. `APP_ORIGIN` phải đúng tên miền thật, vì địa chỉ quay về sau đăng nhập được ghép từ nó.

### File trên máy

| File | Dùng cho |
| --- | --- |
| `.dev.vars` | Secret khi chạy Worker local; tạo từ `.dev.vars.example` |
| `.env` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` cho lệnh `wrangler` và script nhập NCC |

Cả hai đã nằm trong `.gitignore`. Repo này công khai, nên không ghi khóa, mật khẩu hay dữ liệu khách vào bất kỳ file nào được commit.

### Cài đặt trong trang quản trị

Lưu ở bảng `system_settings`, đổi tại `/admin/settings`, có hiệu lực ngay.

| Khóa | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `pricing.default_margin_pct` | 15 | % lãi khi sản phẩm và danh mục đều để trống |
| `pricing.usd_vnd_rate` | 25.500 | Tỷ giá USD và USDT |
| `pricing.idr_vnd_rate` | 1,65 | Tỷ giá IDR |
| `wallet.min_topup_vnd` | 10.000 | Nạp ví tối thiểu |
| `wallet.max_topup_vnd` | 5.000.000 | Nạp ví tối đa |
| `support.zalo_url`, `support.telegram_url`, `support.messenger_url` | trống | Nút hỗ trợ nổi trên web |
| `alerts.telegram_enabled` | bật | Bật tắt cảnh báo Telegram quản trị |
| `telegram.shop_enabled` | bật | Bật tắt cửa hàng & mua hàng trên bot Telegram |
| `telegram.broadcast_enabled` | bật | Bật tắt tự động báo sản phẩm mới & bổ sung tồn kho trên Telegram |
| `telegram.broadcast_channel_id` | trống | Channel hoặc nhóm Telegram công khai nhận thông báo SP mới/tồn kho (tùy chọn) |
| `alerts.telegram_bot_token` | trống | Token bot, đã mã hóa; ưu tiên hơn secret |
| `alerts.telegram_chat_id` | trống | Nơi nhận cảnh báo quản trị; ưu tiên hơn secret |

## Deploy

1. Kiểm tra trước:

   ```powershell
   npm run typecheck && npm test && npm run build
   ```

2. Có đổi database thì chạy file đổi database trước, xem [Đổi database](#đổi-database).

3. Push lên `main`. Pages nối với GitHub nên tự build và deploy giao diện.

4. Có sửa `workers/**` hoặc `wrangler.worker.jsonc` thì deploy Worker:

   ```powershell
   npm run deploy -- --env=production
   ```

5. Mở <https://tiemdigital.pages.dev/api/health>, phải thấy `"ok": true`.

Script deploy kiểm tra cấu hình và hai secret bắt buộc, chạy typecheck, build rồi mới deploy. Nó **không** chạy test và **không** đổi database.

Pages thường xong trước Worker, nên có vài phút giao diện mới gọi API cũ. Khi thêm API mới, giữ API cũ chạy được cho tới lúc deploy xong cả hai.

### Quay lại bản trước

- **Worker:** lệnh dưới đây đưa Worker về bản liền trước.

  ```powershell
  npx wrangler rollback --config wrangler.worker.jsonc --env production
  ```

- **Giao diện:** Cloudflare Dashboard → Workers & Pages → `tiemdigital` → Deployments → chọn bản cũ → Rollback.
- **Database:** không tự quay lại theo. Khôi phục từ bản sao lưu hoặc D1 Time Travel.

## Đổi database

`workers/db/schema.sql` luôn là cấu trúc đầy đủ mới nhất, dùng để tạo database mới. Database đã có dữ liệu thì chạy thêm từng file đổi, theo thứ tự:

| File | Dành cho |
| --- | --- |
| `workers/db/connect-hub.sql` | Database tạo trước khi nối hub (trước commit `b6bc218`) |
| `workers/db/migrations/2026-12-30-logos-variants.sql` | Thêm logo và biến thể sản phẩm |
| `workers/db/migrations/2026-12-30-offer-metadata.sql` | Thêm tên và giá gốc ở NCC |
| `workers/db/migrations/2026-12-31-supplier-balance-meta.sql` | Thêm số dư gốc, tiền tệ gốc và lỗi đồng bộ số dư NCC |
| `workers/db/migrations/2027-01-01-telegram-shop.sql` | Thêm bảng người theo dõi, mã liên kết Web ↔ Telegram, hàng đợi thông báo sản phẩm/tồn kho và index `user(telegramChatId)` |

- Mỗi file chỉ chạy **một lần**. Không có bảng ghi lại file nào đã chạy; chạy lại sẽ báo `duplicate column name`.
- Ba cột `bot_url`, `badge_color`, `sort_order` của bảng `suppliers` không có file riêng. Database tạo trước commit `853943a` phải thêm tay theo `schema.sql`.
- Production đã đủ các cột trên, kiểm tra ngày 30/12/2026.

Các bước trên production:

1. Sao lưu ra ngoài thư mục repo:

   ```powershell
   npx wrangler d1 export tiemdigital-v2-production --remote --config wrangler.worker.jsonc --env production --output D:\Backup\tiemdigital-v2.sql
   ```

2. Chạy file đổi:

   ```powershell
   npx wrangler d1 execute tiemdigital-v2-production --remote --config wrangler.worker.jsonc --env production --file workers/db/migrations/<ten-file>.sql
   ```

3. Deploy Worker.

Khi thêm thay đổi mới: sửa `schema.sql`, tạo file `workers/db/migrations/<ngày>-<nội-dung>.sql` tương ứng, và chỉ thêm bảng hoặc cột để Worker cũ vẫn chạy được trong lúc deploy. Không chạy `seed.sql` trên production, vì file đó chứa sản phẩm mẫu.

## Lịch chạy tự động

| Lịch | Việc làm |
| --- | --- |
| Mỗi phút | Giao dự phòng tối đa 10 đơn đã nhận chuyển khoản nhưng còn cờ `fulfillment_due = 1`; đóng phiếu quá hạn và tự hủy đơn chuyển khoản chưa thanh toán tương ứng; hỏi lại tối đa 30 lần mua NCC đang chờ; đồng bộ webhook Telegram khi cần và xả hàng đợi thông báo SP mới/tồn kho |
| Mỗi 15 phút | Đồng bộ song song số dư ví NCC cùng giá vốn và tồn kho cho sản phẩm đang bán hoặc hết hàng |
| 02:00 UTC (09:00 giờ Việt Nam) | Đối soát ví với sổ cái, xóa phiên đăng nhập hết hạn, dọn mã liên kết Telegram hết hạn và lịch sử broadcast cũ |

Việc hằng ngày đi nhờ lịch 15 phút, vì gói Cloudflare miễn phí chỉ có 5 lịch cho cả tài khoản.

## Nhập nhà cung cấp

- **Từng NCC:** trang `/admin/suppliers`, điền địa chỉ, adapter và API key.
- **Từ Gum Tool:** script đọc bảng `mmo_providers` trong D1 của Gum Tool, mã hóa API key rồi ghi thẳng vào D1 **production**.

  ```powershell
  $env:DELIVERY_KEY = '<khóa đang dùng trên production>'
  node scripts/import-gumtool-suppliers.mjs
  Remove-Item Env:DELIVERY_KEY
  ```

  Script cần `.env` của cả hai dự án. Gum Tool nằm ở chỗ khác `D:/Project/Gum/GumTool` thì đặt thêm `GUMTOOL_ROOT`. Khóa sai thì API key ghi vào sẽ không giải mã được.

Trước khi bật bán, mua thử một món rẻ nhất ở mỗi NCC. Adapter được dựng từ tài liệu API và test bằng dữ liệu giả lập, nên lần mua thật đầu tiên mới xác nhận được định dạng trả về.

## Bot Telegram (quản trị & cửa hàng khách hàng)

Cài ở `/admin/settings`: dán token bot, nhắn cho bot một tin, bấm dò Chat ID, lưu rồi gửi thử.

Chính bot này phục vụ đồng thời hai luồng:
- **Quản trị (`alerts.telegram_chat_id`):** Cảnh báo vận hành tiếng Việt (HTML) và nút duyệt nhanh.
- **Cửa hàng khách hàng (chat riêng `private`):** Đồng bộ danh mục, sản phẩm, biến thể, tồn kho, tìm kiếm, liên kết tài khoản Web ↔ Telegram 2 chiều (`/start link_<token>`, `/link <CODE>`, hoặc từ bot qua `/account?tg_link=<token>`), mua bằng ví hoặc VietQR PNG (ảnh QR dùng chung dữ liệu Hub), tự gửi mã hàng khi thanh toán xong và phát thông báo khi có sản phẩm mới hoặc bổ sung tồn kho (có chống spam restock 5 phút và hỗ trợ kênh công khai tùy chọn).

Webhook `/api/telegram/webhook` (đăng ký cả `message` và `callback_query`, phiên bản trạng thái `2`) được tự động đăng ký khi lưu cài đặt, bấm **Gửi tin thử**, gọi `/api/account/telegram`, chạy cron mỗi phút hoặc khi gửi cảnh báo có nút bấm duyệt nhanh. Khi bấm **Dò Chat ID** mà gặp xung đột webhook (HTTP 409), hệ thống tự gỡ tạm webhook để đọc `getUpdates` rồi đăng ký lại ở bước lưu hoặc gửi thử.

| Cảnh báo | Nghĩa | Thao tác nhanh trên Telegram |
| --- | --- | --- |
| `🚨 CẢNH BÁO KHẨN · LỆCH SỔ CÁI VÍ` | Số dư ví lệch sổ cái | Nút **Chạy đối soát lại**; dừng cộng trừ ví tay, xem [Ví lệch sổ cái](#ví-lệch-sổ-cái) |
| `🚨 LỖI HỆ THỐNG · HTTP 500` | API gặp lỗi chưa xử lý | Xem log Worker bằng `wrangler tail` |
| `🚨 LỖI GIAO ĐƠN ĐÃ THANH TOÁN` | Đơn đã nhận tiền nhưng giao lỗi | Nút **Thử giao lại đơn**; xem [Đơn đã trả tiền nhưng chưa giao](#đơn-đã-trả-tiền-nhưng-chưa-giao) |
| `⚠️ SỐ DƯ NHÀ CUNG CẤP THẤP` | Số dư ví NCC xuống dưới ngưỡng cảnh báo | Nút **Kiểm tra lại số dư** hoặc nạp thêm tiền |
| `🚨 GIAO DỊCH NCC KHÔNG RÕ KẾT QUẢ` | Lần mua lỗi mạng, đã khóa mua trùng và đang tự dò lại | Mở trang Ticket để theo dõi |
| `🚨 SỰ CỐ NCC · CẦN KIỂM TRA THỦ CÔNG` | Gián đoạn kết nối ở NCC không có API tra cứu | Nút **Đã check NCC · Giao lại** (xác nhận 2 bước) |
| `🚨 GIAO DỊCH NCC CẦN XÁC MINH` | Lần mua bị gián đoạn hoặc quá 24 giờ | Nút **Đã check NCC · Giao lại** (xác nhận 2 bước) |
| `🔁 CHUYỂN NGUỒN DỰ PHÒNG KHI GIAO ĐƠN` / `🔁 ĐANG DÙNG NGUỒN NCC DỰ PHÒNG` | Nguồn chính hết hàng, đang dùng nguồn dự phòng | Mở trang Sản phẩm xem lại giá vốn và lãi |
| `🚨 HẾT NGUỒN NCC KHI GIAO ĐƠN` | Mọi nguồn NCC đều hết/lỗi khi giao đơn | Nút **Thử giao lại đơn** hoặc xử lý ticket |
| `⚠️ SẢN PHẨM TỰ CHUYỂN HẾT HÀNG` | Không còn nguồn NCC còn hàng, web tự chuyển Hết hàng | Nút **Đồng bộ lại NCC** |
| `✅ CÓ HÀNG TRỞ LẠI · ĐÃ MỞ BÁN` | NCC có hàng lại, sản phẩm tự mở bán | Không cần làm gì |
| `⚠️ TẠM NGỪNG BÁN · GIÁ VỐN BIẾN ĐỘNG` / `NGUY CƠ BÁN LỖ` | Giá vốn đổi quá 30% hoặc vượt giá bán cố định | Nút **Duyệt & bán …** / **Duyệt vốn · giữ …** / **Tăng giá lên …** hoặc **Chuyển hết hàng** |
| `⚠️ KHO RIÊNG SẮP HẾT HÀNG` / `🚨 HẾT KHO RIÊNG KHI GIAO ĐƠN` | Kho riêng sắp hết hoặc không đủ giao | Nút **Thử giao lại đơn** (khi hết kho lúc giao) và nhập kho |
| `📦 ĐƠN GIAO TAY MỚI` | Có đơn giao tay | Giao trong trang Đơn hàng |
| `🎫 TICKET BẢO HÀNH MỚI` / `TICKET HỖ TRỢ MỚI` | Khách tạo ticket mới (kèm đầy đủ thông tin khách, đơn hàng/sản phẩm, lý do, tiêu đề và mô tả lỗi) | Mở trang Ticket trả lời khách |
| `🖼️ ẢNH ĐÍNH KÈM TICKET` | Khách tải ảnh bằng chứng lên ticket (gửi kèm ảnh hoặc tệp nếu Telegram từ chối định dạng) | Mở trang Ticket xem chi tiết |

Tin nhắn tiếp theo của khách trong ticket đã có thì không gửi cảnh báo, nên vẫn phải mở trang ticket hằng ngày.

## Xử lý sự cố

Xem log trực tiếp của Worker:

```powershell
npx wrangler tail --config wrangler.worker.jsonc --env production
```

### Đơn đã trả tiền nhưng chưa giao

1. Mở đơn ở `/admin/orders`, xem danh sách lần mua NCC.
2. Lần mua **đang xử lý** hoặc **không rõ kết quả**: hệ thống vẫn tự hỏi lại NCC. Bấm thử giao lại cũng không mua thêm phần này.
3. Lần mua **đã tạo ticket**: hệ thống không biết NCC đã giao hay chưa và không hỏi lại nữa. Tra mã mua (`purchase_key`) hoặc mã đơn trên trang NCC:
   - NCC đã giao: chép hàng vào ô giao tay của đơn.
   - NCC chắc chắn không bán: tích ô xác nhận rồi thử giao lại. Xác nhận sai thì sẽ mua hai lần.
4. Mọi lần mua đều **thất bại**: đổi nguồn hoặc nhập kho rồi thử giao lại, hoặc giao tay.

Worker dừng giữa lúc gọi NCC thì sau 15 phút lần mua đó tự chuyển thành ticket và có cảnh báo giao dịch NCC cần xác minh.

### Khách chuyển khoản nhưng đơn chưa nhận tiền

1. Xem `/admin/payments`. Có khoản tiền ở đó thì hub đã báo, kiểm tra tiếp ở đơn hoặc ví của khách.
2. Không có thì mở trang giao dịch của hub để gán khoản tiền cho đúng khách. Hub sẽ báo lại sang web này.

Tiền trả đủ một đơn còn chờ thì đơn được giao. Mọi trường hợp khác, kể cả chuyển thiếu, tiền được cộng vào ví khách.

### Ví lệch sổ cái

1. Chạy đối soát ở `/admin/finance` để xem tài khoản nào lệch.
2. So sổ cái với đơn hàng và khoản tiền của tài khoản đó.
3. Bù bằng thao tác cộng hoặc trừ ví có ghi lý do. Không sửa thẳng bảng `wallet_ledger`: trigger của database chặn sửa và xóa.

### Khách không đăng nhập được

| Trên trang `/auth` | Nguyên nhân |
| --- | --- |
| `error=expired` | Quá 30 phút hoặc mở nhiều tab; đăng nhập lại |
| `error=banned` | Tài khoản bị khóa ở hub |
| `error=unavailable` | Hub không trả lời hoặc `HUB_SECRET` không khớp |

Khóa tài khoản hoặc đổi mật khẩu ở hub có hiệu lực ở đây sau tối đa khoảng 5 phút hoạt động của người dùng đó.
