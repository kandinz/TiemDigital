# Tiệm Digital v2 — Thiết kế hệ thống (Greenfield Rewrite)

Ngày chốt: 26/12/2026

## 1. Quyết định kiến trúc đã chốt

1. **Viết mới hoàn toàn (greenfield)**: Không khôi phục commit `5a4b218`. Toàn bộ mã nguồn mới nằm trên nhánh `feat/v2-platform`, không sửa và không commit `.env`.
2. **Stack hạ tầng Cloudflare**: React 19 + Vite 8 + Tailwind CSS v4 + Hono v5 (Cloudflare Workers Static Assets) + Cloudflare D1 + Cloudflare KV (lưu ảnh ticket/bảo hành riêng tư vì tài khoản chưa bật R2) + Queues (tùy chọn) + Better Auth (`1.7.x`, native D1 binding + `username` plugin) + Zod v4 + Vitest.
3. **Schema D1 mới sạch hoàn toàn**: Thiết kế từ đầu tại `workers/db/schema.sql`, không gánh bảng cũ.
4. **Thanh toán Nam A Bank qua Gmail + SePay dự phòng**: Dùng chung dãy số tiền lẻ duy nhất (`discount_vnd` ưu tiên `1..99`, sau đó `100..499`) trên cả `order` và `wallet_topup`, kiểm tra chống giả mạo email, chống trùng lặp theo `external_message_id`, nới dung sai giờ chuyển 2 phút, giữ chỗ 60 phút sau khi đơn hết hạn.
5. **Chính sách Ticket-First (KHÔNG tự động hoàn tiền)**: Không có bất kỳ luồng tự động nào tự cộng tiền/hoàn tiền vào ví (hết hàng tất cả NCC, kết quả NCC không rõ, chuyển khoản trễ/lệch/không khớp, yêu cầu bảo hành). Mọi ngoại lệ đều tự động tạo `ticket` để admin kiểm tra và xử lý. Admin vẫn có thao tác điều chỉnh/cộng ví thủ công có kiểm soát (idempotent + lý do bắt buộc + `audit_logs`).
6. **Cổng cắm mở rộng cho Mốc 2 & Mốc 3**:
   - `PaymentMailProvider` (`workers/payments/provider.ts`): sẵn sàng ghép `gmail.ts`, `imap.ts`, `namABank.ts`, `topupMail.ts` từ `docs/vendor-ref/` ở Mốc 2.
   - `SupplierAdapter` registry (`workers/suppliers/registry.ts`): sẵn sàng ghép 21 adapter từ `docs/vendor-ref/` ở Mốc 3.

## 2. Ranh giới các mô-đun backend (`workers/`)

- `workers/db/schema.sql` & `workers/db/seed.sql`: Schema D1 duy nhất và dữ liệu mẫu.
- `workers/lib/`: Helper thuần túy (`crypto.ts` AES-256-GCM, `pricing.ts`, `paymentAmount.ts`, `warranty.ts`, `auth.ts`, `ids.ts`, `settings.ts`).
- `workers/payments/provider.ts`: Interface `PaymentMailProvider` và kiểu `ParsedBankEmail`.
- `workers/suppliers/registry.ts`: Interface `SupplierAdapter` (kèm `capabilityGroup` và `purchaseKey` bắt buộc) và registry.
- `workers/services/`:
  - `audit.ts`, `notifications.ts`
  - `wallet.ts`: Sổ cái bất biến (`BEFORE UPDATE`/`BEFORE DELETE` triggers), trừ tiền nguyên tử không âm, cộng tiền idempotent, đối soát hằng ngày.
  - `payments.ts`: Tạo `payment_intents`, xử lý email ngân hàng vào `bank_inbox`, khớp đúng hạn / trễ hạn tạo ticket / chống giả mạo.
  - `suppliers.ts`: Điều phối đa NCC theo `priority ASC`, lưu `purchase_key` trước khi gọi HTTP, backoff `1m, 2m, 5m, 10m, 30m` tới `24h`, giao thiếu mua bù, hết nguồn tạo ticket.
  - `orders.ts`: Tạo đơn idempotent, thanh toán ví hoặc QR Nam A Bank, xuất kho mã hóa / giao tay / đa NCC, projection DTO khách không lộ giá vốn hay NCC.
  - `tickets.ts`: Ticket hỗ trợ / bảo hành / sự cố giao hàng / sự cố thanh toán, upload/đọc ảnh Cloudflare KV riêng tư có kiểm tra quyền sở hữu, xử lý đồng thời nguyên tử (1 lần duy nhất), thống kê tỷ lệ lỗi & chi phí bảo hành theo NCC.
- `workers/routes/` & `workers/routes/admin/`: Các route Hono v5 tách module rõ ràng.
- `workers/cron.ts`: Tách 3 lịch cron (`* * * * *`, `*/15 * * * *`, `0 2 * * *`).
- `workers/index.ts`: Entrypoint Worker (`fetch`, `scheduled`, `queue`).

## 3. Ranh giới giao diện (`src/`)

- **Storefront khách hàng**: Danh mục, tìm kiếm, chi tiết sản phẩm (có ô nhập thông tin riêng khi cần nâng cấp chính chủ), phiếu thanh toán QR Nam A Bank đếm ngược 15 phút, ví & sổ cái, đơn hàng với thẻ tài khoản/key giải mã theo từng đơn vị + đếm ngược bảo hành + nút Báo lỗi đính kèm ảnh, ticket, trang pháp lý (4 mục công khai).
- **Admin Workbench** (`src/pages/admin/`): Tách 8 màn hình độc lập (Dashboard, Sản phẩm & NCC gắn kèm, Kho hàng, Đơn hàng, Ticket & Bảo hành, Thanh toán & Gmail/Inbox, Nhà cung cấp & Thống kê lỗi, Tài chính & Đối soát).

## 4. Lộ trình tiếp theo

- **Mốc 1 (hiện tại)**: Toàn bộ nền tảng v2, API, frontend, bộ kiểm thử tự động cho 10 tình huống mất tiền/bảo mật cốt lõi.
- **Mốc 2**: Người dùng chép mã tham khảo Gmail/Nam A Bank vào `docs/vendor-ref/` để triển khai `PaymentMailProvider` thật.
- **Mốc 3**: Người dùng chép 21 adapter NCC vào `docs/vendor-ref/` để đăng ký vào `workers/suppliers/registry.ts` và thử nghiệm từng NCC.
