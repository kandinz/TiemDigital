# API Tiệm Digital

Mọi endpoint nằm dưới `/api`, nhận và trả JSON, trừ chỗ tải file. Mã nguồn ở `workers/routes/`; schema Zod trong từng file là nguồn đúng nhất khi có khác biệt.

## Quy ước

- **Đăng nhập:** cookie `td_shop_session` (HttpOnly, SameSite=Lax, 30 ngày). Không có token API.
- **Tiền:** số nguyên đồng, tên trường kết thúc bằng `Vnd`.
- **Thời gian:** mili giây Unix.
- **Lỗi:** `{ "error": "..." }`, kèm `issues` khi dữ liệu gửi lên không hợp lệ.

| Mã | Ý nghĩa |
| --- | --- |
| 400 | Dữ liệu không hợp lệ |
| 401 | Chưa đăng nhập, hoặc chữ ký của hub sai |
| 402 | Ví không đủ tiền |
| 403 | Không phải chủ sở hữu hoặc không phải admin |
| 404 | Không tìm thấy |
| 409 | Xung đột trạng thái: đã xử lý, đang được dùng, trùng |
| 500 | Lỗi chưa xử lý; Worker gửi cảnh báo Telegram |
| 503 | Hub chưa nhận chuyển khoản được |

## Công khai

| Endpoint | Việc làm |
| --- | --- |
| `GET /health` | Kiểm tra Worker đang chạy |
| `GET /catalog/categories` | Danh mục đang bật |
| `GET /catalog/categories/:id/preview` | Trang meta OpenGraph gọn nhẹ (`twitter:card="summary"` kèm `og:image` logo PNG/JPEG/WebP) để Telegram hiển thị ảnh thu nhỏ khi mở danh mục; trình duyệt thường được chuyển hướng `302` về `/?category=<slug>` |
| `GET /catalog/products?category=&q=` | Sản phẩm chưa ẩn, kèm biến thể và `inStock`; không trả số tồn kho hay giá vốn |
| `GET /catalog/products/:slug` | Chi tiết một sản phẩm |
| `GET /catalog/support` | Link Zalo, Telegram, Messenger hỗ trợ (`support`) và thông tin bot cửa hàng Telegram công khai (`telegramBot`) khi cửa hàng Telegram đang bật |
| `GET /catalog/media/:fileName` | Logo danh mục và sản phẩm (PNG, JPEG, WebP, GIF, SVG), cache một năm; SVG trả kèm CSP `sandbox` |

## Đăng nhập và tài khoản

| Endpoint | Quyền | Việc làm |
| --- | --- | --- |
| `GET /auth/login`, `GET /auth/register` | Công khai | Chuyển sang trang đăng nhập hoặc đăng ký của hub |
| `GET /auth/callback/hub` | Công khai | Hub đưa người dùng về đây; đổi mã lấy hồ sơ rồi mở phiên |
| `POST /auth/sign-out` | Công khai | Xóa phiên, trả `next` để đăng xuất cả ở hub |
| `GET /me` | Công khai | Người dùng hiện tại và số dư ví; `user: null` khi chưa đăng nhập |
| `PATCH /account/profile` | Khách | Sửa `name`, `telegramChatId` (bỏ qua trường `telegramChatId` thì giữ nguyên giá trị cũ) |
| `GET /account/telegram` | Khách | Trạng thái liên kết Telegram, username bot và tùy chọn nhận thông báo hàng mới/tồn kho |
| `POST /account/telegram/link-token` | Khách | Tạo deep-link `https://t.me/<bot>?start=link_<token>` và mã dự phòng `/link <CODE>` (hạn 15 phút, dùng 1 lần) |
| `GET /account/telegram/link-preview?token=` | Khách | Xem trước thông tin tài khoản Telegram đang chờ xác nhận từ luồng Telegram → Web |
| `POST /account/telegram/link-complete` | Khách | Xác nhận gắn tài khoản Telegram vào tài khoản Web đang đăng nhập (`{ token }`) |
| `PATCH /account/telegram/preferences` | Khách | Bật/tắt `notifyProducts` cho tài khoản Telegram đã liên kết |
| `DELETE /account/telegram/link` | Khách | Ngắt kết nối Telegram khỏi tài khoản Web hiện tại |
| `GET /hub/:page` | Công khai | Chuyển tới trang của hub: `account`, `users`, `payments`, `bank` |

Đăng nhập lỗi thì quay về `/auth?error=` với `expired`, `banned` hoặc `unavailable`.

## Khách hàng

Tất cả yêu cầu đăng nhập. Khách chỉ đọc được dữ liệu của mình; admin đọc được của mọi người.

### Đơn hàng

| Endpoint | Việc làm |
| --- | --- |
| `POST /orders` | Tạo đơn |
| `GET /orders` | 100 đơn gần nhất; tự hủy các đơn `bank_qr` chưa trả đã quá hạn trước khi trả về |
| `GET /orders/:id` | Chi tiết đơn, kèm hàng đã giao đã giải mã và phiếu thanh toán; tự hủy nếu đơn `bank_qr` chưa trả đã quá `expiresAt`; nếu đơn đã trả mà còn cờ `fulfillment_due = 1` thì tự kích hoạt giao dự phòng trước khi trả về |

Nội dung `POST /orders`:

```json
{
  "items": [
    {
      "productId": "prod_...",
      "variantId": "var_...",
      "quantity": 1,
      "customerInputValue": "ten@gmail.com"
    }
  ],
  "paymentMethod": "wallet",
  "idempotencyKey": "ord_...",
  "customerNote": ""
}
```

- Mỗi đơn 1–20 dòng, mỗi dòng 1–50 món.
- `paymentMethod` là `wallet` hoặc `bank_qr`.
- `variantId` bỏ trống thì lấy biến thể mặc định, nếu sản phẩm có biến thể.
- `customerInputValue` bắt buộc khi sản phẩm yêu cầu khách nhập thông tin.
- `idempotencyKey` dài 8–120 ký tự. Gửi lại cùng khóa thì nhận lại đơn cũ với mã 200 và `replayed: true`; đơn mới trả mã 201.

### Thanh toán và ví

| Endpoint | Việc làm |
| --- | --- |
| `GET /payments/intents/:id` | Trạng thái một phiếu chuyển khoản; trang chờ thanh toán hỏi mỗi 3 giây (1 giây khi đã nhận tiền nhưng đơn đang giao). Khi quá `expiresAt`, API cập nhật phiếu thành `expired` và tự hủy đơn `pending_payment` chưa trả tương ứng. Với đơn đã khớp tiền, API tự giao dự phòng nếu còn `fulfillment_due = 1` và trả thêm `orderStatus`, `fulfillmentReady` |
| `GET /payments/intents/:id/qr` | Proxy ảnh mã VietQR cùng nguồn (SVG hoặc PNG) của phiếu chuyển khoản cho chủ phiếu hoặc admin, tránh lỗi CORS khi tải ảnh QR về thiết bị |
| `GET /wallet` | Số dư và hạn mức nạp |
| `GET /wallet/ledger?type=&limit=&offset=` | Lịch sử ví, tối đa 200 dòng mỗi lần |
| `POST /wallet/topup` | Tạo phiếu nạp ví với `amountVnd` |

`type` nhận `topup`, `topup_promo`, `order_debit`, `admin_credit`, `admin_debit`.

### Ticket

| Endpoint | Việc làm |
| --- | --- |
| `POST /tickets` | Tạo ticket `warranty_claim` (cần `deliveredItemId`) hoặc `general_support` |
| `GET /tickets` | 100 ticket gần nhất |
| `GET /tickets/:id` | Chi tiết, tin nhắn, ảnh. Ticket do hệ thống tạo chỉ hiện lời báo chung; nội dung gốc có ở `/admin/tickets` |
| `POST /tickets/:id/messages` | Gửi tin nhắn với `body` |
| `POST /tickets/:id/attachments` | Tải ảnh PNG, JPEG hoặc WebP, tối đa 5 MB, trường `file` |
| `GET /tickets/:id/attachments/:attachmentId` | Xem ảnh |

## Hub gọi vào

`POST /hub/events` nhận báo tiền từ hub, không dùng cookie. Yêu cầu phải có:

- `X-Hub-Timestamp`: giây Unix, lệch không quá 5 phút.
- `X-Hub-Signature`: `sha256=` và HMAC-SHA256 của `<timestamp>.<body>`, khóa là `HUB_SECRET`.

```json
{
  "transactionId": "ma-giao-dich",
  "type": "paid",
  "ref": "TD-ABCD2345",
  "userId": "id-nguoi-dung",
  "amount": 98964,
  "paidAt": 1767000000000
}
```

`type` là `paid` (hub tự khớp) hoặc `assigned` (admin gán tay). `ref` có thể là `null`. Mỗi `transactionId` chỉ tính một lần; hub gửi lại cho tới khi nhận mã 2xx. Khi khoản tiền trả đủ một đơn hàng, Worker tự chiếm cờ `fulfillment_due` và giao hàng ngay (chờ tối đa 8 giây rồi tiếp tục chạy nền bằng `waitUntil`).

## Telegram webhook

`POST /telegram/webhook` nhận đồng thời tin nhắn mua hàng của khách (`message` trong chat riêng) và thao tác bấm nút inline (`callback_query`) từ Telegram, không dùng cookie.

- Xác thực bắt buộc header `X-Telegram-Bot-Api-Secret-Token` khớp `TELEGRAM_WEBHOOK_SECRET` (hoặc HMAC-SHA256 suy dẫn từ `DELIVERY_KEY` và bot token). Sai hoặc thiếu trả mã `401`.
- **Cửa hàng khách hàng (`message` riêng & callback `tg:*`):** Hoạt động khi `telegram.shop_enabled` bật. Đồng bộ trực tiếp danh mục, sản phẩm, biến thể, trạng thái còn hàng, tìm kiếm, ví, đơn hàng và thanh toán VietQR PNG với Web. Hỗ trợ lệnh `/start`, `/shop`, `/search`, `/orders`, `/wallet`, `/account`, `/link`, `/unlink`, `/notify`, `/help`.
- **Cảnh báo & duyệt nhanh quản trị:** Chỉ chấp nhận thao tác từ đúng Chat ID quản trị đã cấu hình (`alerts.telegram_chat_id`) khi `alerts.telegram_enabled` bật; kênh chat khác nhận popup từ chối và webhook vẫn trả `200` để Telegram không gửi lặp. Hỗ trợ duyệt giá/mở bán lại (`pa`, `pk`), chuyển hết hàng thủ công (`po`), thử giao lại đơn (`or`, kèm xác nhận 2 bước `oc` → `ox` / `cx` cho đơn có giao dịch NCC `escalated_ticket`, tự gửi cập nhật cho khách nếu đã liên kết Telegram), đồng bộ NCC sản phẩm (`ps`), kiểm tra lại số dư NCC (`sb`), chạy lại đối soát ví (`fr`) và nút kiểm tra kết nối (`test:ok`).

## Quản trị

Mọi endpoint dưới `/admin` yêu cầu quyền `admin`.

### Tổng quan, người dùng, tài chính

| Endpoint | Việc làm |
| --- | --- |
| `GET /admin/dashboard?period=` | Số liệu theo `day`, `week` (mặc định), `month`, `all`; kèm cảnh báo và biểu đồ 14 ngày |
| `GET /admin/users?q=&role=&status=` | 200 người dùng mới nhất, kèm số dư và tổng chi |
| `GET /admin/payments/inbox` | 100 khoản tiền gần nhất hub đã báo |
| `GET /admin/finance/ledger?type=` | 200 dòng sổ cái gần nhất và tổng hợp |
| `GET /admin/finance/users` | 100 người dùng mới nhất để chọn khi cộng hoặc trừ ví |
| `POST /admin/finance/adjust` | Cộng hoặc trừ ví: `userId`, `direction` (`credit`, `debit`), `amountVnd`, `reason`, `idempotencyKey` |
| `POST /admin/finance/reconcile` | Đối soát ví với sổ cái ngay |
| `GET /admin/finance/audit-logs?severity=&action=` | 150 dòng nhật ký gần nhất |

### Danh mục, sản phẩm, kho

| Endpoint | Việc làm |
| --- | --- |
| `GET`, `POST /admin/categories` | Danh sách, tạo danh mục |
| `PUT /admin/categories/reorder` | Đổi thứ tự hiển thị với `orderedIds` |
| `PUT`, `DELETE /admin/categories/:id` | Sửa, xóa; danh mục còn sản phẩm thì không xóa được |
| `POST /admin/media/upload` | Tải logo PNG, JPEG, WebP, GIF hoặc SVG (chặn script và tài nguyên ngoài), tối đa 2 MB, trường `file` |
| `GET`, `POST /admin/products` | Danh sách, tạo sản phẩm kèm `variants` (tối đa 30) và `offers` (tối đa 20) |
| `PUT /admin/products/:id` | Sửa sản phẩm; gửi `variants` hoặc `offers` thì thay toàn bộ danh sách đó |
| `PATCH /admin/products/:id/status` | Đổi nhanh sang `active`, `out_of_stock` hoặc `archived` (ẩn) |
| `DELETE /admin/products/:id` | Xóa; sản phẩm đã có đơn thì chỉ ẩn được |
| `POST /admin/products/:id/offers` | Thêm hoặc cập nhật một nguồn NCC |
| `PUT /admin/products/:id/offers` | Thay toàn bộ nguồn NCC |
| `DELETE /admin/products/:id/offers/:offerId` | Gỡ một nguồn NCC |
| `POST /admin/products/:id/sync-offers` | Hỏi NCC giá và tồn kho ngay |
| `POST /admin/products/:id/approve-price` | Duyệt giá vốn đang chờ và mở bán lại |
| `POST /admin/products/categories`, `PUT /admin/products/categories/:id` | Bản cũ của API danh mục; dùng `/admin/categories` thay thế |
| `GET /admin/stock` | Số lượng còn, đã bán, lỗi theo sản phẩm |
| `POST /admin/stock/import` | Nhập kho: `productId`, `costVnd`, `linesText` (mỗi dòng một món, tối đa 500 dòng) |
| `GET /admin/stock/items?productId=&status=&q=&page=&pageSize=` | Từng món trong kho, đã giải mã; tối đa 100 món mỗi trang. Tìm theo `q` chỉ quét 1.000 món mới nhất, vượt quá thì trả `searchTruncated: true` |
| `PATCH /admin/stock/items/:id` | Sửa `payload`, `costVnd` hoặc `status` (`available`, `defective`); món đã bán hoặc đang giữ chỗ trả 409 |
| `POST /admin/stock/items/bulk` | `action` là `delete`, `mark_available` hoặc `mark_defective` cho tối đa 100 `ids`; bỏ qua món đã bán hoặc đang giữ chỗ |

### Đơn hàng và ticket

| Endpoint | Việc làm |
| --- | --- |
| `GET /admin/orders?status=` | 100 đơn gần nhất kèm lãi; tự hết hạn phiếu và hủy các đơn `bank_qr` quá hạn trước khi trả về |
| `GET /admin/orders/:id` | Chi tiết đơn, các lần mua NCC và hàng đã giao; tự hủy nếu đơn `bank_qr` chưa trả đã quá hạn |
| `POST /admin/orders/:id/retry-fulfillment` | Giao lại phần chưa giao và không đang chờ NCC; trả `status` và `waitingUnits` (số món còn chờ NCC). Đơn có lần mua đã chuyển thành ticket thì trả 409 cho tới khi gửi `supplierChecked: true`, xem [cách xử lý](van-hanh.md#đơn-đã-trả-tiền-nhưng-chưa-giao) |
| `POST /admin/orders/:id/manual-deliver` | Giao tay: `orderItemId`, `payloads` (tối đa 50), `unitCostVnd` |
| `GET /admin/tickets?status=&category=` | 150 ticket, ticket mở và gấp xếp trước |
| `GET /admin/tickets/:id` | Chi tiết ticket |
| `POST /admin/tickets/:id/resolve` | Đóng ticket một lần duy nhất, bắt buộc `resolutionNote` |
| `PATCH /admin/tickets/:id/supplier-claim` | Ghi trạng thái và số tiền NCC bồi hoàn |

`action` khi đóng ticket:

| Giá trị | Cần thêm | Kết quả |
| --- | --- | --- |
| `replace_from_stock` | | Đổi bằng hàng trong kho riêng, giữ hạn bảo hành cũ |
| `replace_manual` | `replacementPayloads` | Đổi bằng nội dung admin nhập, giữ hạn bảo hành cũ |
| `manual_fulfill` | `replacementPayloads` | Giao phần còn thiếu của đơn |
| `manual_wallet_credit` | `creditVnd` | Cộng tiền vào ví khách |
| `reject` | | Từ chối |
| `note_only` | | Chỉ ghi chú rồi đóng |

### Nhà cung cấp

| Endpoint | Việc làm |
| --- | --- |
| `GET /admin/suppliers` | Danh sách NCC (ưu tiên số dư cao nhất trước) kèm tỷ lệ lỗi, chi phí bảo hành, tỷ giá, số dư quy đổi/ngoại tệ gốc, lỗi đồng bộ và cờ `supportsBalance`; không trả API key |
| `POST /admin/suppliers` | Thêm NCC |
| `POST /admin/suppliers/bulk` | Thêm hoặc cập nhật tối đa 100 NCC theo `code` |
| `PUT`, `DELETE /admin/suppliers/:id` | Sửa, xóa; NCC đang gắn sản phẩm hoặc đã có lịch sử mua thì không xóa được |
| `POST /admin/suppliers/:id/sync` | Hỏi số dư trực tiếp tại một NCC (giữ số dư cũ và lưu `balanceError` nếu lỗi) |
| `POST /admin/suppliers/sync-balances` | Đồng bộ song song số dư ví cho toàn bộ NCC đang bật |
| `POST /admin/suppliers/sync-now` | Đồng bộ song song số dư mọi NCC và giá mọi sản phẩm |
| `GET /admin/suppliers/catalog?supplierId=` | Gộp hàng của mọi NCC đang bật, hoặc của một NCC |
| `GET /admin/suppliers/:id/catalog` | Hàng của một NCC |
| `GET /admin/suppliers/purchases?status=&supplierId=` | 150 lần mua gần nhất |

### Cài đặt

| Endpoint | Việc làm |
| --- | --- |
| `GET`, `PUT /admin/settings` | Đọc, lưu cài đặt (gồm bật/tắt cửa hàng Telegram, thông báo SP mới/tồn kho, kênh thông báo công khai và thống kê subscriber/liên kết); token bot Telegram không bao giờ được trả về |
| `POST /admin/settings/telegram/detect-chat` | Tìm Chat ID từ các tin nhắn gần đây gửi cho bot |
| `POST /admin/settings/telegram/test` | Gửi tin thử |
