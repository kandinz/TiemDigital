# Kế hoạch triển khai web bán hàng Tiệm Digital

26/12/2026 · Khanhdq

> **Kế hoạch ban đầu, giữ lại để tra cứu.** Dự án đã chọn viết mới thay vì khôi phục code cũ. Hệ thống đang chạy được mô tả ở [Thiết kế hệ thống](specs/2026-12-26-tiem-digital-v2-design.md); khi hai bên khác nhau thì theo tài liệu đó. Các ô chưa đánh dấu bên dưới là của kế hoạch cũ, không phản ánh tiến độ.

## Thực tế so với kế hoạch (30/12/2026)

| Kế hoạch | Thực tế |
| --- | --- |
| Khôi phục code từ `5a4b218` | Viết mới toàn bộ, database cũng làm lại |
| Better Auth, đăng nhập ngay tại web | Đăng nhập qua hub chung ở `/id` |
| Web tự đọc Gmail, SePay dự phòng | Hub đọc Gmail rồi báo tiền sang; không dùng SePay |
| Tự hoàn tiền vào ví khi hết nguồn | Không tự hoàn; tạo ticket cho admin xử lý |
| R2 lưu ảnh, Queues giao hàng | KV lưu ảnh, cron mỗi phút giao hàng |

| Giai đoạn | Tình trạng |
| --- | --- |
| 0. Sao lưu và khôi phục | Bỏ, vì viết mới. Repo GitHub vẫn đang công khai |
| 1. Dọn nền | Xong phần code; staging chưa dựng |
| 2. Nhận tiền | Xong, qua hub |
| 3. Tự mua NCC | Xong phần code; chưa mua thử thật từng NCC |
| 4. Giá bán và tự đăng bán | Xong |
| 5. Bảo hành | Xong; hoàn tiền do admin nhập số, không tính sẵn theo ngày |
| 6. Chạy thử và mở bán | Đã có trang điều khoản, bảo mật, bảo hành; phần chạy thử và [việc pháp lý](#việc-pháp-lý-cần-làm-rõ) còn mở |

## Tóm tắt

Khôi phục bản code trước ngày 02/11/2026 rồi nâng cấp, không viết lại từ đầu. Bản đó đã có tài khoản, ví, sổ cái, tự mua nhà cung cấp (NCC) và trang quản trị; 129/129 test đạt và build được khi chạy lại ngày 26/12/2026.

Bốn phần phải làm mới:

1. **Nhận tiền bằng Gmail**, lấy từ TiemDigitalFlow, thay cho SePay.
2. **Tự mua NCC an toàn hơn**: nhiều nguồn cho một sản phẩm, chống mua trùng, tự theo dõi đơn giao chậm, tự hoàn tiền vào ví.
3. **Bảo hành cho khách**: khách tự gửi yêu cầu, shop đổi hàng hoặc hoàn tiền.
4. **Sửa giá bán**: web đang hiện một sản phẩm giá 862.453.499.969đ.

### Cần bạn chốt trước khi code

- [ ] Khôi phục code cũ hay làm lại từ đầu? Đề xuất: khôi phục, vì phần tiền và đơn hàng đã có test.
- [ ] Tài khoản Nam A Bank nào nhận tiền cho shop? Đề xuất: một số tài khoản riêng, không dùng chung với TiemDigitalFlow.
- [ ] Khi mọi NCC đều lỗi, hoàn tiền vào ví ngay hay chờ bạn duyệt? Đề xuất: hoàn ngay nếu chắc chắn chưa mua được, còn lại chờ duyệt.
- [ ] Dùng gói Cloudflare Workers trả phí (từ 5 USD/tháng)? Đề xuất: có, trước khi mở bán thật.

## Hiện trạng

Web đang chạy là bản build cũ; nhánh `main` thì trống. Commit `1e3827e` (02/11/2026) xóa toàn bộ code, commit ngay trước đó là `5a4b218` vẫn đủ. API danh mục trên web vẫn trả về 10 sản phẩm.

| Yêu cầu | Bản cũ đã có | Còn thiếu |
| --- | --- | --- |
| Đăng ký, đăng nhập | Username hoặc email + mật khẩu, mã email, Telegram, quên mật khẩu | Cập nhật thư viện Better Auth đang có cảnh báo bảo mật mức cao |
| Ví số dư | Sổ cái không sửa được, không cho âm, chống trừ hai lần | Trang rút gọn lịch sử, bộ lọc |
| Thanh toán trực tiếp | QR qua SePay, chỉ ngân hàng ACB | Đọc Gmail báo số dư |
| Bán lại hàng NCC | 18 adapter, tự mua sau khi khách trả tiền | Mỗi sản phẩm chỉ gắn được 1 NCC; chưa có 3 adapter mới của Gum Tool |
| Tự đăng bán | Kho tài khoản/key mã hóa, xuất kho tự động | Loại hàng giao tay (nâng cấp chính chủ) |
| Bảo hành | Ghi chú nội bộ trong sổ giao dịch NCC | Hạn bảo hành theo đơn, khách gửi yêu cầu, đổi hàng, hoàn tiền |
| Quản trị | Sản phẩm, đơn, khách, tài chính, đối soát, nhật ký | Hai file giao diện quá lớn (4.228 và 1.845 dòng), khó sửa |

Có thể lấy thêm từ `Gum Tool` phần đã thiết kế cho bot Telegram: nhiều nguồn NCC theo thứ tự ưu tiên, chặn bán lỗ, phiếu bảo hành.

## Luồng mua hàng

Khách trả đủ tiền thì hệ thống tự lấy hàng theo nguồn đã gắn cho sản phẩm. Admin chỉ xử lý hàng giao tay và các lần mua NCC không rõ kết quả.

```mermaid
flowchart TD
    A["Khách tạo đơn<br/>chốt giá và số lượng"] --> B["Trả bằng ví<br/>trừ ngay, không cho âm"]
    A --> C["Chuyển khoản QR<br/>đọc Gmail, khớp đúng số tiền"]
    B --> D["Đơn đã thanh toán<br/>ghi sổ cái, vào hàng chờ giao"]
    C --> D
    D --> E["Kho riêng<br/>xuất kho ngay"]
    D --> F["Nhà cung cấp<br/>tự mua theo thứ tự ưu tiên"]
    D --> G["Giao tay<br/>admin nhập hàng cho khách"]
    F --> H["Có hàng<br/>mã hóa rồi lưu"]
    F --> I["NCC đang xử lý<br/>tự hỏi lại tới khi có"]
    F --> J["NCC báo lỗi<br/>thử nguồn kế tiếp"]
    F --> K["Không rõ kết quả<br/>không mua lại, tra cứu mã đơn trước"]
    I --> H
    J -->|hết nguồn| L["Hoàn tiền vào ví"]
    K -->|vẫn không rõ| M["Admin đối soát"]
    E --> N["Giao hàng trong trang đơn hàng,<br/>bắt đầu tính bảo hành"]
    H --> N
    G --> N
```

Tiền lãi của đơn là giá bán trừ giá vốn thực tế lúc mua NCC. Khách chỉ thấy các trạng thái: chờ thanh toán, đang chuẩn bị, giao một phần, đã giao, đã hoàn tiền; tên NCC và giá vốn không bao giờ hiện ra ngoài.

## Thanh toán

Khách trả bằng số dư ví hoặc chuyển khoản. Cả hai ghi vào cùng một sổ cái, và tiền chuyển khoản được nhận ra nhờ mỗi đơn có một số tiền lẻ riêng.

### Chuyển khoản, đọc Gmail

Giải pháp trong TiemDigitalFlow chạy với Nam A Bank. Mail báo số dư của ngân hàng này không có nội dung chuyển khoản, nên phải khớp bằng số tiền:

1. Web tạo đơn và bớt vài chục đồng để ra số tiền không trùng đơn nào đang chờ, ví dụ 99.000đ thành 98.964đ.
2. Khách quét VietQR có sẵn số tiền, có 15 phút để chuyển.
3. Nam A Bank gửi mail báo số dư. Worker đăng nhập Gmail bằng mật khẩu ứng dụng và chỉ đọc, không đánh dấu mail.
4. Worker kiểm tra mail thật do ngân hàng gửi, đúng tài khoản và tên chủ tài khoản, rồi khớp số tiền với đơn.
5. Đơn chuyển sang đã thanh toán và vào hàng chờ giao.

Cần chép sang: `gmail.ts`, `imap.ts`, `namABank.ts`, `topupMail.ts` và test đi kèm. Các điểm phải sửa cho web bán hàng:

| Điểm | Cách làm |
| --- | --- |
| Đơn hàng và nạp ví dùng chung hộp thư | Số tiền lẻ phải khác nhau trên cả hai loại, dùng chung bảng `intents` |
| Nạp ví 100.000đ nhưng khách chuyển 99.964đ | Cộng đủ 100.000đ vào ví, phần lệch ghi là khuyến mãi; nếu không khách sẽ thiếu tiền mua món 100.000đ |
| Mail chỉ ghi giờ tới phút | Nới 2 phút khi so giờ chuyển với giờ tạo đơn; ràng buộc cũ trong D1 sẽ đẩy nhầm khoản này sang chờ duyệt |
| Chuyển trễ, trong 60 phút sau khi đơn hết hạn | Số tiền vẫn được giữ chỗ nên còn nhận ra khách: cộng vào ví, không tự giao hàng theo giá cũ |
| Chuyển thiếu, thừa hoặc không khớp | Vào danh sách chưa khớp để admin gán cho đơn hoặc ví |
| Nhiều đơn cùng giá | Mỗi mức giá chứa được 72 đơn đang chờ khi bớt dưới 100đ, sau đó bớt tới dưới 500đ |
| Gmail lỗi hoặc mật khẩu ứng dụng hết hiệu lực | Báo admin qua Telegram; giữ SePay làm cách nhận tiền dự phòng, bật tắt trong trang quản trị |

> ⚠️ Shop phải dùng số tài khoản khác TiemDigitalFlow và khác cả 4 số cuối. Hai web không biết số tiền lẻ của nhau, nên dùng chung tài khoản thì một lần chuyển có thể được tính tiền ở cả hai nơi.

### Ví số dư

Phần ví của bản cũ giữ nguyên: số tiền là số nguyên đồng, không cho âm, sổ cái không sửa hay xóa được, bấm hai lần không trừ hai lần. Bổ sung:

- Hoàn tiền vào ví cho mọi đơn. Bản cũ chỉ hoàn được đơn trả bằng ví, không hoàn đơn chuyển khoản.
- Hoàn một phần, dùng cho bảo hành; mỗi yêu cầu bảo hành chỉ hoàn được một lần.
- Hạn mức nạp 10.000đ đến 5.000.000đ mỗi lần, như cấu hình mặc định hiện có.
- Số dư chỉ dùng mua hàng tại shop: không rút tiền mặt, không chuyển cho người khác.

## Nhà cung cấp và giá bán

Mỗi sản phẩm gắn được nhiều NCC theo thứ tự ưu tiên. Đơn đi lần lượt qua từng nguồn cho tới khi mua được, và không bao giờ mua lại khi chưa biết lần trước ra sao.

### Chống mua trùng

Đây là rủi ro mất tiền lớn nhất. Các adapter trong Gum Tool đang tạo mã chống trùng ngẫu nhiên ở mỗi lần gọi, nên gọi lại sau khi mất mạng sẽ thành một đơn mua mới. Cách sửa: thêm `purchaseKey` vào `OrderParams`, sinh từ mã giao hàng và nguồn, lưu vào D1 trước khi gọi NCC.

Mã chống trùng chỉ có tác dụng với NCC nào nhận nó. Đọc code 21 adapter cho thấy 4 nhóm:

| Nhóm | Adapter | Mất kết nối giữa chừng | NCC nhận đơn nhưng giao chậm |
| --- | --- | --- | --- |
| Có gửi mã, tra được đơn (8) | aitools, apisieure68, bite, chipitishop, kaigubai, pandoradigital, phuongai, storebat | Gửi lại cùng mã | Tự tra trạng thái đơn |
| Có gửi mã, chưa tra được từng đơn (5) | daiphuc, fatcatstore, primedigital, prodseller, tdsreseller | Gửi lại cùng mã | Tự dò lịch sử đơn |
| Không gửi mã, tra được đơn (7) | chodaumoi, digitalcore, fishymarket, hylehubstore, prastyaneki, shopnguyenanh, taphoabanlo | Không gửi lại; dò lịch sử đơn, không thấy thì chờ admin | Tự tra trạng thái đơn |
| Không có cả hai (1) | aiverse | Không gửi lại; dò lịch sử đơn, không thấy thì chờ admin | Tự dò lịch sử đơn |

Riêng chodaumoi không có API lịch sử đơn nên mất kết nối là chuyển thẳng cho admin. Trước khi bật tự gửi lại cho một NCC, gửi thử hai lần cùng mã với món rẻ nhất để chắc NCC chỉ trừ tiền một lần.

### Quy tắc tự mua

1. Kiểm tra giá, tồn kho và số dư ví tại NCC ngay trước khi mua.
2. Giá vốn cao hơn số tiền khách đã trả thì bỏ qua nguồn đó.
3. NCC báo lỗi rõ ràng (hết hàng, thiếu số dư, sai sản phẩm) thì sang nguồn kế tiếp; hết nguồn thì hoàn vào ví.
4. NCC nhận đơn nhưng chưa giao thì tự hỏi lại sau 1, 2, 5, 10 rồi mỗi 30 phút; quá 24 giờ thì báo admin. Bản cũ không tự hỏi lại, admin phải bấm tay.
5. Giao thiếu số lượng thì giao trước phần đã có, mua tiếp phần thiếu ở nguồn kế tiếp.
6. Số dư tại NCC xuống dưới ngưỡng thì báo Telegram; không còn nguồn nào đủ tiền thì sản phẩm tự chuyển sang hết hàng.
7. Sản phẩm nâng cấp chính chủ có ô nhập riêng (email, tên tài khoản) và gửi đúng giá trị đó cho NCC. Bản cũ gửi email đăng ký của khách.

### Giá bán

Giá bán = giá vốn × (1 + % lãi), làm tròn lên 1.000đ. Mức lãi đặt theo từng sản phẩm, để trống thì lấy theo danh mục rồi tới mức chung.

Code cũ chỉ nâng giá theo NCC mà không bao giờ hạ. NCC báo sai giá một lần là giá bán bị đẩy lên và giữ nguyên ở đó, nhiều khả năng đây là nguồn gốc của sản phẩm giá 862 tỷ (id 10). Quy tắc mới:

- **Tự động theo %**: giá bán lên và xuống theo giá vốn.
- **Giá cố định**: admin tự đặt; giá vốn vượt giá bán thì tạm ngừng bán và báo admin.
- Giá vốn đổi quá 30% trong một lần đồng bộ thì giữ giá cũ, tạm ngừng bán và chờ admin xác nhận.
- Giá bán tự động không vượt 100.000.000đ, bằng giới hạn của ô nhập tay hiện có.

### Tự đăng bán

Admin tạo sản phẩm với một trong ba nguồn: kho riêng (dán danh sách tài khoản hoặc key, mỗi dòng một món), NCC, hoặc giao tay. Một sản phẩm có thể dùng kho riêng trước, hết kho mới mua NCC.

## Bảo hành

Hạn bảo hành tính từ lúc giao và lưu riêng cho từng tài khoản hoặc key đã giao. Mua 5 tài khoản mà hỏng 1 thì chỉ xử lý đúng tài khoản đó.

1. Admin đặt thời hạn cho sản phẩm (không bảo hành, số ngày, số tháng, trọn đời) và điều kiện. Khi khách mua, hai thông tin này được chép vào đơn, nên sửa sản phẩm sau đó không ảnh hưởng đơn cũ.
2. Khách mở trang đơn hàng, thấy số ngày còn lại và nút **Báo lỗi** ở từng món.
3. Khách chọn lý do, mô tả, đính kèm ảnh. Mỗi món chỉ có một yêu cầu đang mở.
4. Admin nhận thông báo Telegram, xem lại hàng đã giao, giá vốn, NCC và lịch sử của khách rồi chọn cách xử lý.
5. Khách nhận hàng đổi hoặc tiền hoàn ngay trong đơn, kèm thông báo.
6. Nếu hàng từ NCC, admin ghi yêu cầu bồi hoàn với NCC và số tiền thu lại được.

| Cách xử lý | Khi nào dùng | Tiền và hạn bảo hành |
| --- | --- | --- |
| Đổi hàng | Còn kho hoặc NCC còn hàng | Lấy từ kho hoặc tự mua NCC; giữ nguyên ngày hết hạn cũ |
| Hoàn theo ngày còn lại | Hết hàng để đổi | Giá mua × số ngày còn lại ÷ tổng số ngày, cộng vào ví |
| Hoàn toàn bộ | Lỗi ngay khi nhận, trong 24 giờ đầu | Cộng đủ giá mua vào ví |
| Từ chối | Hết hạn hoặc sai điều kiện | Bắt buộc ghi lý do, khách đọc được |

Hàng bảo hành trọn đời không có tổng số ngày, nên admin nhập số tiền hoàn khi xử lý. Ảnh khách gửi lưu ở kho riêng tư, vì kho ảnh hiện có của web là công khai.

Trang quản trị có thêm tỷ lệ lỗi và chi phí bảo hành theo từng NCC. Hai con số này trừ vào tiền lãi và dùng để xếp lại thứ tự ưu tiên NCC.

## Kiến trúc và dữ liệu

Giữ kiến trúc của bản cũ: React trên Pages, một Worker `tiemdigital-production` và database D1 cùng tên. Thêm R2 cho ảnh bảo hành, và đổi cron từ 5 phút xuống 1 phút để nhận tiền nhanh.

```mermaid
flowchart LR
    U["Khách, admin<br/>trình duyệt"] --> P["Pages<br/>giao diện React"]
    P --> W["Worker API<br/>đăng nhập, đơn hàng, ví, thanh toán,<br/>tự mua NCC, xuất kho, bảo hành, quản trị"]
    CR["Cron mỗi phút<br/>đọc mail, giao đơn chờ"] --> W
    W --> GM["Gmail<br/>mail báo số dư"]
    W --> NC["API các NCC<br/>giá, mua, tra đơn"]
    W --> TG["Telegram<br/>báo khách, admin"]
    W --> Q["Queues<br/>việc cần chạy ngay"]
    W --> DB[("D1<br/>đơn, ví, sổ cái")]
    W --> R2[("R2 riêng tư<br/>ảnh bảo hành")]
```

Cron mỗi phút chỉ đọc mail và xử lý đơn chờ. Đồng bộ giá NCC chạy mỗi 15 phút, chỉ với sản phẩm đang đăng bán; đối soát sổ cái chạy mỗi ngày một lần.

### Thay đổi trong database

Chỉ thêm bảng và cột, không xóa dữ liệu khách, ví hay đơn cũ. Mỗi lần đổi đều sao lưu trước và chạy thử trên staging.

| Bảng | Mới hay sửa | Nội dung chính |
| --- | --- | --- |
| `product_offers` | Mới | Nhiều NCC cho một sản phẩm: thứ tự ưu tiên, giá vốn, tồn kho, bật tắt. Thay `product_sources` chỉ cho 1 NCC |
| `supplier_purchases` | Mới | Mỗi lần gọi mua: `purchase_key` duy nhất, trạng thái, mã đơn NCC, giá vốn, giờ hỏi lại kế tiếp |
| `delivered_items` | Mới | Từng tài khoản hoặc key đã giao, mã hóa, ngày hết hạn bảo hành |
| `warranty_claims` | Mới | Yêu cầu bảo hành: lý do, ảnh, cách xử lý, tiền hoàn, tiền thu lại từ NCC |
| `products` | Sửa | Kiểu giá, % lãi, thời hạn và điều kiện bảo hành, ô nhập cho khách, giao tay |
| `intents` | Sửa | Giá gốc, số tiền lẻ đã bớt, giờ hết giữ chỗ số tiền |
| `inbox`, ràng buộc khớp tiền | Sửa | Nhận thêm nguồn Gmail, nới 2 phút giờ chuyển |
| `mmo_providers` | Sửa | Mã hóa API key (hiện lưu dạng chữ thường), ngưỡng cảnh báo số dư |

### Code

- `workers/payments/`: phần Gmail lấy từ TiemDigitalFlow, SePay giữ làm dự phòng.
- `workers/suppliers/`: 21 adapter theo bản mới của Gum Tool, thêm `purchaseKey`.
- `workers/warranty.ts`: tính hạn, yêu cầu, đổi hàng, hoàn tiền.
- `src/pages/admin/`: tách `CommerceAdmin.tsx` và `AdminPage.tsx` thành từng màn hình.
- Bỏ `modules/mmo` (giao diện Vue cũ, không còn dùng).

## Lộ trình

Làm lần lượt 7 giai đoạn, xong tiêu chí của giai đoạn này mới sang giai đoạn sau. Web hiện tại vẫn chạy cho tới giai đoạn 6, vì mọi thay đổi nằm trên nhánh riêng và staging.

### Giai đoạn 0: Sao lưu và khôi phục

- [ ] Đặt file `.env` vào `D:\Project\TiemDigital`, kiểm tra token bằng `wrangler whoami`
- [ ] Ngừng bán sản phẩm id 10 đang sai giá trên trang quản trị hiện tại
- [ ] Sao lưu D1 production ra thư mục ngoài repo
- [ ] Khôi phục code từ `5a4b218` trên nhánh `khoi-phuc`
- [ ] Cập nhật Better Auth, Hono, Vite: `npm audit` đang báo 3 lỗ hổng (1 nghiêm trọng, 1 cao, 1 trung bình)
- [ ] Chuyển repo GitHub sang riêng tư; hiện ai cũng đọc được code thanh toán

```powershell
cd D:\Project\TiemDigital
npx wrangler whoami
mkdir D:\Backup
npx wrangler d1 export tiemdigital-production --remote --output D:\Backup\tiemdigital-truoc-nang-cap.sql
git switch -c khoi-phuc
git restore --source=5a4b218 --staged --worktree .
git commit -m "chore: khoi phuc code tu 5a4b218"
npm ci
npm run typecheck
npm test
npm run build
```

**Xong khi:** có file sao lưu mở đọc được, nhánh `khoi-phuc` build được và đủ 129 test đạt.

### Giai đoạn 1: Dọn nền

- [ ] Tạo staging: Worker, D1, Queues riêng và một tài khoản admin thử
- [ ] Bỏ `modules/mmo`, tách hai file giao diện quản trị lớn
- [ ] Tách cron: mail và đơn mỗi phút, giá NCC mỗi 15 phút, đối soát mỗi ngày
- [ ] Bỏ yêu cầu bắt buộc có secret SePay trong `scripts/deploy.mjs`

**Xong khi:** staging chạy đủ các màn hình như bản cũ.

### Giai đoạn 2: Nhận tiền qua Gmail

- [ ] Chép phần đọc Gmail và test từ TiemDigitalFlow
- [ ] Thêm số tiền lẻ riêng cho đơn hàng và nạp ví, dùng chung một dãy
- [ ] Trang quản trị: nhập tài khoản ngân hàng, Gmail, mật khẩu ứng dụng; đăng nhập thử trước khi lưu
- [ ] Trang chờ thanh toán: QR, đồng hồ 15 phút, tự chuyển khi nhận được tiền
- [ ] Danh sách tiền chưa khớp và nút gán cho đơn hoặc ví

**Xong khi:** chuyển thật 3 khoản nhỏ (trả đơn, nạp ví, chuyển trễ) đều vào đúng chỗ và sổ cái khớp sao kê.

### Giai đoạn 3: Tự mua NCC

- [ ] Chuyển 21 adapter mới, thêm `purchaseKey` và lưu trước khi gọi
- [ ] Nhiều NCC cho một sản phẩm, tự chuyển nguồn khi lỗi
- [ ] Tự hỏi lại đơn giao chậm, tự hoàn ví khi hết nguồn
- [ ] Hoàn tiền vào ví cho cả đơn chuyển khoản
- [ ] Mã hóa API key NCC, cảnh báo số dư thấp qua Telegram
- [ ] Ô nhập thông tin riêng cho sản phẩm nâng cấp chính chủ

**Xong khi:** mỗi NCC đang dùng đã mua thử một món rẻ nhất; ngắt mạng giữa chừng không tạo đơn mua thứ hai.

### Giai đoạn 4: Giá bán và tự đăng bán

- [ ] Hai kiểu giá, chặn giá vốn nhảy bất thường
- [ ] Màn hình chọn sản phẩm NCC để đăng bán: so giá giữa các NCC, đặt % lãi, sửa tên và mô tả
- [ ] Nhập kho hàng loạt, cảnh báo sắp hết hàng
- [ ] Loại hàng giao tay và hàng chờ xử lý cho admin

**Xong khi:** đăng được một sản phẩm cho mỗi nguồn (kho, NCC, giao tay) và mua thử thành công.

### Giai đoạn 5: Bảo hành

- [ ] Thời hạn và điều kiện theo sản phẩm, chép vào đơn khi bán
- [ ] Trang đơn hàng: số ngày còn lại, nút Báo lỗi, đính kèm ảnh
- [ ] Màn hình admin: đổi hàng, hoàn theo ngày, hoàn toàn bộ, từ chối
- [ ] Theo dõi bồi hoàn từ NCC, tỷ lệ lỗi và chi phí theo NCC
- [ ] Gắn hạn bảo hành cho đơn cũ theo dữ liệu trong `mmo_transactions`

**Xong khi:** chạy trọn 4 cách xử lý trên staging, tiền hoàn vào ví đúng và không hoàn được hai lần.

### Giai đoạn 6: Chạy thử và mở bán

- [ ] Trang điều khoản, bảo mật, chính sách bảo hành và khiếu nại
- [ ] Đưa thay đổi database lên production sau khi sao lưu lại
- [ ] Deploy Worker trước, giao diện sau
- [ ] Mở cho vài khách quen, giới hạn nạp 500.000đ, đối chiếu sao kê mỗi ngày trong 7 ngày
- [ ] Mở bán rộng, trả hạn mức nạp về 5.000.000đ

**Xong khi:** 7 ngày liền sổ cái khớp sao kê và không có đơn mua trùng.

## Kiểm thử trước khi mở bán

Mười tình huống dưới đây phải có test tự động, vì sai một cái là mất tiền thật.

| Tình huống | Kết quả đúng |
| --- | --- |
| Bấm mua hai lần cùng lúc bằng ví | Một đơn, trừ tiền một lần |
| Hai đơn cùng lúc, ví chỉ đủ một | Một đơn thành công, ví không âm |
| Đọc cùng một mail nhiều lần | Cộng tiền một lần |
| Mail giả mang địa chỉ ngân hàng | Bỏ qua, ghi cảnh báo |
| Khách chuyển sau khi đơn hết hạn 20 phút | Cộng vào ví, không giao hàng |
| NCC đã trừ tiền nhưng mất kết nối | Không mua lần hai; tìm ra đơn hoặc chờ admin |
| NCC thứ nhất hết hàng | Tự mua NCC thứ hai |
| Mọi NCC đều hết hàng | Hoàn đủ tiền vào ví, báo khách |
| Hai admin cùng hoàn tiền một yêu cầu bảo hành | Hoàn một lần |
| Khách A mở đơn hoặc ảnh bảo hành của khách B | Bị từ chối |

## Rủi ro

| Rủi ro | Cách xử lý |
| --- | --- |
| Hãng khóa tài khoản bán lại. Điều khoản của nhiều hãng không cho bán lại hoặc dùng chung tài khoản | Ghi rõ điều kiện bảo hành, giữ lại một phần lãi làm quỹ bảo hành, bỏ NCC có tỷ lệ lỗi cao |
| NCC ngừng hoạt động khi còn tiền trong ví của họ | Nạp ít, nhiều lần; mỗi sản phẩm bán chạy có ít nhất 2 nguồn |
| Gmail hoặc Nam A Bank đổi mẫu mail | Mail không đọc được sẽ báo admin ngay; bật SePay thay thế |
| Vượt giới hạn gói miễn phí của Cloudflare | Dùng gói trả phí: gói miễn phí chỉ cho [10 ms CPU và 50 lời gọi ra ngoài mỗi lượt](https://developers.cloudflare.com/workers/platform/limits/), và từ 01/09/2026 [D1 báo lỗi khi vượt hạn mức ngày](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/) |
| Mất `DELIVERY_KEY` | Không giải mã được hàng đã giao và kho; sao lưu khóa ở nơi khác `.env` |
| Telegram yêu cầu dùng Stars cho hàng số bán trong bot | Bán trên web là chính, bot chỉ thông báo và mở web |

### Việc pháp lý cần làm rõ

Phần này chỉ là thông tin tham khảo, nên hỏi luật sư hoặc Sở Công Thương trước khi mở bán.

- [ ] **Thông báo website.** Luật Thương mại điện tử số 122/2025/QH15 [có hiệu lực từ 01/07/2026](https://thuvienphapluat.vn/van-ban/Thuong-mai/Luat-Thuong-mai-dien-tu-2025-so-122-2025-QH15-662035.aspx?tab=7). Thủ tục thông báo nền tảng kinh doanh trực tiếp có chức năng đặt hàng [thuộc thẩm quyền UBND cấp tỉnh](https://lsvn.vn/son-la-trien-khai-thuc-hien-luat-thuong-mai-dien-tu-a177539.html). Hỏi Sở Công Thương nơi bạn đăng ký kinh doanh về hồ sơ.
- [ ] **Thông tin phải công khai.** [Khoản 1 Điều 11](https://hethongphapluat.com/luat-thuong-mai-dien-tu-2025/khoan-1-dieu-11) nêu 4 mục: chủ quản nền tảng, chính sách bảo mật, quyền và nghĩa vụ các bên, cách tiếp nhận khiếu nại.
- [ ] **Ví số dư.** Dịch vụ ví điện tử là [dịch vụ trung gian thanh toán phải có giấy phép](https://vneconomy.vn/to-chuc-cung-ung-vi-dien-tu-phai-co-von-toi-thieu-50-ty-dong.htm) của Ngân hàng Nhà nước. Số dư của shop chỉ dùng mua hàng tại shop, không rút và không chuyển; cần luật sư xác nhận cách làm này nằm ngoài quy định, nhất là sau [Nghị định 436/2026/NĐ-CP](https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/12/123-vbhn-nhnn.signed.pdf) sửa Nghị định 52/2024.
- [ ] **Thuế và hóa đơn.** Chốt hình thức kinh doanh và cách xuất hóa đơn với kế toán.

## Cấu hình và secret

File `.env` chỉ nằm trên máy bạn và chỉ dùng để deploy. Khóa mà web cần khi chạy thì lưu trong secret của Worker; mật khẩu Gmail và API key NCC nhập ở trang quản trị rồi mã hóa trong D1.

| Nơi lưu | Tên | Dùng cho |
| --- | --- | --- |
| `.env` | `CLOUDFLARE_ACCOUNT_EMAIL`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Deploy, sao lưu và sửa D1 |
| Secret của Worker | `BETTER_AUTH_SECRET`, `TURNSTILE_SECRET` | Đăng nhập, chặn bot |
| Secret của Worker | `DELIVERY_KEY` | Mã hóa hàng đã giao, kho, mật khẩu Gmail, API key NCC |
| Secret của Worker | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Bot và thông báo |
| Secret của Worker, không bắt buộc | `SEPAY_WEBHOOK_SECRET`, `SEPAY_API_TOKEN` | Cách nhận tiền dự phòng |
| D1, đã mã hóa | Gmail, mật khẩu ứng dụng, số tài khoản, API key NCC | Đổi được ngay trên trang quản trị |

Token Cloudflare cần quyền sửa Workers Scripts, D1, Pages, Queues và R2 trên đúng tài khoản này, không cần quyền nào khác. `DELIVERY_KEY` đang dùng trên production phải giữ nguyên, nếu đổi thì hàng đã giao trước đây không mở được.
