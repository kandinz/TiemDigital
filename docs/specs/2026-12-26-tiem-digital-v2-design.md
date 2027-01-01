# Tiệm Digital v2: Thiết kế hệ thống

Chốt lần đầu 26/12/2026, cập nhật theo code ngày 30/12/2026.

Tài liệu này mô tả hệ thống đang chạy và lý do đằng sau. Danh sách endpoint ở [API](../api.md); cài đặt, deploy và sự cố ở [Vận hành](../van-hanh.md).

## Quyết định đã chốt

1. **Viết mới hoàn toàn.** Không khôi phục bản cũ ở commit `5a4b218`. Cấu trúc database cũng làm lại từ đầu.
2. **Tài khoản và tiền chuyển khoản do trung tâm chung quản lý.** Hub ở `https://tiemdigital.pages.dev/id` giữ mật khẩu, quyền, tài khoản ngân hàng và hộp thư báo số dư cho cả Tiệm Digital và TiemDigitalFlow. Web này không lưu mật khẩu và không đọc mail.
3. **Không tự hoàn tiền.** Hết nguồn hàng, kết quả mua không rõ hay yêu cầu bảo hành đều thành ticket để admin quyết định. Admin cộng ví tay, bắt buộc có lý do và để lại nhật ký.
4. **Tiền luôn là số nguyên đồng.** Mọi thay đổi số dư đều có một dòng trong sổ cái không sửa, không xóa được.
5. **Ảnh lưu ở Cloudflare KV**, vì tài khoản chưa bật R2.

## Tổng quan

```mermaid
flowchart LR
    B["Trình duyệt"] --> P["Cloudflare Pages<br/>giao diện React"]
    P -->|"/api/*"| W["Worker API<br/>Hono"]
    P -->|"/id/*"| H["Hub chung<br/>tài khoản, thanh toán"]
    W -->|"xin số tiền, đọc hồ sơ"| H
    H -->|"báo tiền có chữ ký"| W
    W --> D["D1"]
    W --> K["KV<br/>ảnh ticket, logo"]
    W --> S["Nhà cung cấp"]
    W --> T["Telegram<br/>cảnh báo admin"]
    C["Cron<br/>1 phút, 15 phút"] --> W
```

Pages chuyển `/api/*` và `/id/*` bằng service binding, nên trình duyệt chỉ thấy một tên miền và cookie không phải đi qua tên miền khác.

## Đăng nhập

1. Khách bấm đăng nhập, Worker tạo `state` và mã PKCE rồi chuyển sang hub.
2. Đăng nhập xong, hub đưa về `/api/auth/callback/hub` kèm mã dùng một lần.
3. Worker đổi mã lấy hồ sơ, lưu vào bảng `user` rồi mở phiên 30 ngày. D1 chỉ giữ bản băm của mã phiên.
4. Khi khách còn dùng web, cứ 5 phút Worker đọc lại hồ sơ một lần. Tài khoản bị khóa hoặc đổi mật khẩu ở hub thì phiên ở đây cũng mất hiệu lực.

Quyền `admin` lấy từ hub, không sửa được ở web này.

## Đặt hàng và thanh toán

Mỗi đơn có `idempotencyKey` do trình duyệt tạo. Gửi lại cùng khóa thì nhận lại đơn cũ. Trang mua hàng giữ nguyên khóa khi khách bấm lại với cùng nội dung, nên mất mạng rồi bấm lại không tạo thêm đơn.

| Cách trả | Diễn biến |
| --- | --- |
| Ví | Trừ tiền rồi giao ngay trong cùng yêu cầu. Ví không đủ thì từ chối, số dư không bao giờ âm |
| Chuyển khoản | Xin hub một số tiền riêng, hiện mã QR trong 15 phút. Hub báo tiền về thì hệ thống giao hàng ngay trong cùng lượt xử lý (cron mỗi phút chỉ là lưới dự phòng nếu lần gọi đó bị gián đoạn) |

Hub bớt vài đồng lẻ (dưới 500đ) để mỗi phiếu có số tiền khác nhau. Khi nạp ví, phần bớt được bù lại bằng dòng `topup_promo`.

Khi hub báo có tiền:

| Tình huống | Kết quả |
| --- | --- |
| Đủ tiền cho đơn đang chờ (chưa quá hạn) | Đơn được trả; phần dư vào ví |
| Phiếu nạp ví | Cộng vào ví (kể cả khi đối soát muộn) |
| Quá hạn 15 phút chưa trả | Phiếu chuyển sang `expired`, đơn chưa trả tự động chuyển sang `cancelled` (qua cron mỗi phút và ngay khi đọc đơn/phiếu) |
| Thiếu tiền, đơn không còn chờ (bao gồm đơn đã hủy do quá hạn), hoặc không rõ phiếu | Cộng toàn bộ vào ví khách |
| Trùng mã giao dịch | Bỏ qua |

Hub giữ các khoản không biết của ai để admin gán tay; gán xong hub mới báo sang đây.

Trạng thái đơn: `pending_payment` → `preparing` → `partial` → `delivered` (hoặc `pending_payment` → `cancelled` khi quá hạn chuyển khoản).

## Giao hàng

Mỗi sản phẩm chọn một cách giao:

| `fulfillment_mode` | Cách giao |
| --- | --- |
| `stock` | Lấy từ kho riêng |
| `supplier` | Mua từ NCC |
| `stock_then_supplier` | Kho riêng trước, thiếu thì mua NCC |
| `manual` | Tạo ticket cho admin giao tay |

Hàng giao cho khách được mã hóa, mỗi món một dòng trong `delivered_items`, kèm giá vốn và hạn bảo hành riêng. Phần còn thiếu thành ticket `fulfillment_issue`.

### Mua từ nhà cung cấp

1. Lấy các nguồn (`product_offers`) đang bật, theo `priority` tăng dần.
2. Ghi `purchase_key` vào `supplier_purchases` **trước** khi gọi NCC, để không mất dấu lần mua nếu Worker dừng giữa chừng.
3. Xử lý kết quả:

| Kết quả | Xử lý |
| --- | --- |
| Có hàng | Mã hóa, giao cho khách |
| Giao thiếu | Giao phần đã có, mua bù ở nguồn sau |
| NCC từ chối | Thử nguồn kế tiếp |
| Đang xử lý | Hỏi lại sau 1, 2, 5, 10 rồi 30 phút một lần, quá 24 giờ thì tạo ticket |
| Không rõ kết quả | Dừng, tạo ticket, không mua nguồn khác; NCC có API tra cứu thì tiếp tục hỏi lại |
| Worker dừng giữa lúc gọi | Sau 15 phút tạo ticket, không tự mua lại |
| Hết nguồn | Tạo ticket, báo Telegram |

Giao lại một đơn chỉ mua phần chưa giao và không đang chờ NCC. Điều kiện này nằm ngay trong câu lệnh ghi `purchase_key`, nên hai lượt giao chạy cùng lúc cũng không mua trùng. Mỗi lần mua thử dùng một `purchase_key` mới. Lần mua đã chuyển thành ticket thì admin phải xác nhận đã kiểm tra ở NCC mới mua lại được.

### Adapter

22 adapter được khai báo trong `workers/suppliers/adapters/builtin.ts` và dựng bằng `factory.ts`. `registry.ts` giữ giao diện chung. Nhiều NCC có thể dùng chung một adapter; dữ liệu mẫu có 23 NCC.

| Nhóm | Gửi được mã chống trùng | Tra lại được đơn |
| --- | --- | --- |
| `key_and_lookup` | Có | Có |
| `key_no_lookup` | Có | Không |
| `no_key_with_lookup` | Không | Có |
| `no_key_no_lookup` | Không | Không |

Thêm NCC dùng API kiểu đã có thì chỉ cần thêm trong trang quản trị. API kiểu mới thì thêm một mục vào `builtin.ts` và test ở `tests/supplier-adapters.test.ts`.

## Giá bán và tồn kho

- **Giá cố định** (`fixed`): admin đặt giá bán.
- **Tự tính theo lãi** (`auto_margin`): giá vốn cộng % lãi, làm tròn lên 1.000đ, tối đa 100.000.000đ. % lãi lấy theo thứ tự sản phẩm, danh mục, rồi mặc định 15%.
- **Biến thể:** mỗi sản phẩm có tối đa 30 lựa chọn với giá, giá vốn và bảo hành riêng. Giá biến thể do admin nhập, không tự tính lại khi giá NCC đổi. Nguồn NCC gắn ở cấp sản phẩm, chưa gắn riêng từng biến thể.

Cứ 15 phút hệ thống hỏi lại giá và tồn kho NCC:

| Tình huống | Trạng thái bán |
| --- | --- |
| Giá vốn đổi quá 30% | `paused_price_anomaly`, chờ admin duyệt |
| Giá vốn cao hơn giá bán cố định | `paused_loss_risk`, chờ admin duyệt |
| Mọi nguồn đều hết | `out_of_stock` |
| Có hàng lại | `active` |
| Admin ẩn sản phẩm | `archived` |

Trong kho riêng, admin tìm, sửa, đánh dấu lỗi hoặc xóa được từng món. Món đã bán hoặc đang giữ chỗ bị khóa để kho luôn khớp với đơn hàng.

## Ticket và bảo hành

Bốn loại ticket: `fulfillment_issue`, `warranty_claim`, `payment_issue`, `general_support`. Trạng thái: `open`, `in_progress`, `resolved`, `rejected`.

- Ticket do hệ thống tạo ghi mã NCC, giá vốn và lỗi kỹ thuật cho admin. API của khách thay bằng lời báo chung.
- Điều kiện bảo hành chép vào đơn lúc mua, sửa sản phẩm sau đó không ảnh hưởng đơn cũ.
- Hạn bảo hành tính từ lúc giao, theo ngày, theo tháng hoặc trọn đời.
- Món đổi giữ nguyên hạn của món cũ.
- Mỗi ticket chỉ đóng được một lần, nên hai admin bấm cùng lúc không cộng tiền hai lần.
- Admin ghi lại số tiền NCC bồi hoàn. Trang NCC thống kê tỷ lệ lỗi và chi phí bảo hành.

## Dữ liệu

Cấu trúc đầy đủ ở `workers/db/schema.sql`, gồm 24 bảng:

| Nhóm | Bảng |
| --- | --- |
| Tài khoản | `user`, `session` |
| Ví | `wallets`, `wallet_ledger` |
| Danh mục hàng | `categories`, `products`, `product_variants`, `product_offers`, `stock_items`, `suppliers` |
| Đơn hàng | `orders`, `order_items`, `delivered_items`, `supplier_purchases` |
| Thanh toán | `payment_intents`, `bank_inbox` |
| Hỗ trợ | `tickets`, `ticket_messages`, `ticket_attachments` |
| Telegram | `telegram_subscribers`, `telegram_link_tokens`, `telegram_broadcasts` |
| Hệ thống | `system_settings`, `audit_logs` |

Dữ liệu mã hóa AES-256-GCM bằng khóa sinh từ `DELIVERY_KEY`: nội dung kho, hàng đã giao, phản hồi thô của NCC, API key NCC, token bot Telegram.

## Mã nguồn backend

| Nơi | Nội dung |
| --- | --- |
| `workers/index.ts` | Điểm vào: API, cron, bắt lỗi chung |
| `workers/cron.ts` | Phân việc cho hai lịch chạy |
| `workers/routes/` | Kiểm tra dữ liệu vào, phân quyền, định dạng trả về |
| `workers/services/orders.ts` | Tạo đơn, xuất kho, giao hàng, dữ liệu đơn cho khách |
| `workers/services/payments.ts` | Phiếu thanh toán, khớp tiền |
| `workers/services/wallet.ts` | Cộng trừ ví, sổ cái, đối soát |
| `workers/services/suppliers.ts` | Mua NCC, hỏi lại đơn chờ, đồng bộ giá và tồn kho |
| `workers/services/tickets.ts` | Ticket, ảnh, xử lý bảo hành, thống kê |
| `workers/services/users.ts` | Lưu hồ sơ từ hub, phiên đăng nhập |
| `workers/services/catalog.ts` | Truy vấn danh mục và sản phẩm công khai dùng chung cho Web và Telegram |
| `workers/services/notifications.ts` | Gửi Telegram, webhook, menu lệnh |
| `workers/services/telegramLink.ts` | Liên kết tài khoản Web ↔ Telegram 2 chiều, quản lý subscriber và trạng thái hội thoại |
| `workers/services/telegramBroadcast.ts` | Hàng đợi phát thông báo SP mới/tồn kho và thông báo giao dịch cho khách |
| `workers/services/telegramShop.ts` | Bot cửa hàng tương tác (duyệt SP, tìm kiếm, giỏ/xác nhận, ví, VietQR PNG, đơn hàng) |
| `workers/services/audit.ts` | Ghi nhật ký hệ thống |
| `workers/lib/` | Hàm dùng chung: hub, đăng nhập, mã hóa, giá, bảo hành, cài đặt, mã định danh, tạo ảnh VietQR PNG |

`index.ts` có sẵn hàm `queue()` nhưng chưa cấu hình Cloudflare Queues; đơn chuyển khoản được giao ngay khi nhận báo tiền từ hub (kèm `waitUntil` và cron mỗi phút làm lưới dự phòng).

## Giao diện

**Khách hàng:** trang chủ và tìm kiếm, chi tiết sản phẩm, chờ thanh toán, ví, đơn hàng, ticket, tài khoản, trang pháp lý. Có giao diện sáng và tối, mặc định tối, cùng nút hỗ trợ nổi.

**Quản trị** (`/admin`), 13 màn hình:

| Nhóm | Màn hình |
| --- | --- |
| Chung | Tổng quan |
| Kinh doanh | Đơn hàng, Sản phẩm, Danh mục, Kho hàng |
| Nhà cung cấp | Nhà cung cấp, Nhật ký mua NCC |
| Tài chính & Khách | Người dùng, Thanh toán, Sổ cái & Ví |
| Hỗ trợ & Hệ thống | Ticket & Bảo hành, Nhật ký hệ thống, Cài đặt |

## Kiểm thử

Test ở `tests/` chạy thẳng code Worker với D1 dựng bằng `node:sqlite`, KV và hub giả lập trong `tests/helpers/`. NCC được giả lập bằng cách thay hàm gọi mạng.

D1 giả lập trả kết quả ngay, không có độ trễ mạng. Test cho các thao tác chạy cùng lúc phải bọc D1 bằng `withLatency` trong `tests/helpers/mockD1.ts` thì mới thấy lỗi tranh chấp như trên D1 thật.

## Tình trạng

| Mốc | Tình trạng |
| --- | --- |
| 1. Nền tảng v2, API, giao diện, test | Xong |
| 2. Đăng nhập và nhận tiền qua hub | Xong |
| 3. 22 adapter NCC, nhiều nguồn cho một sản phẩm | Code xong; còn phải mua thử thật từng NCC |
| 4. Bot cửa hàng Telegram, liên kết Web ↔ Telegram, báo SP mới/tồn kho | Code xong |

Chưa có:

- Môi trường staging thật; cấu hình mới là khung.
- Phân trang cho đơn hàng, ticket, người dùng và sổ cái ở trang quản trị; mỗi trang chỉ hiện 100–200 dòng mới nhất.
