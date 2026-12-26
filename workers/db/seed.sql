-- Tiem Digital v2 - Local/Staging seed data
INSERT OR IGNORE INTO system_settings (key, value_json, is_encrypted, updated_at) VALUES
  ('pricing.default_margin_pct', '15', 0, 1766700000000),
  ('wallet.min_topup_vnd', '10000', 0, 1766700000000),
  ('wallet.max_topup_vnd', '5000000', 0, 1766700000000),
  ('payment.sepay_fallback_enabled', 'false', 0, 1766700000000),
  ('payment.namabank_public', '{"bankCode":"970428","bankName":"Nam A Bank","accountNumber":"0000000000","accountName":"CHU TAI KHOAN SHOP","expectedSenderDomains":["namabank.com.vn"],"lastFourDigits":"0000"}', 0, 1766700000000);

INSERT OR IGNORE INTO categories (id, slug, name, description, default_margin_pct, sort_order, is_active, created_at, updated_at) VALUES
  ('cat_ai', 'ai-cong-cu', 'AI & Công cụ làm việc', 'Tài khoản AI, trợ lý viết lách và công cụ năng suất', 15, 1, 1, 1766700000000, 1766700000000),
  ('cat_design', 'thiet-ke-sang-tao', 'Thiết kế & Sáng tạo', 'Phần mềm thiết kế đồ họa, chỉnh sửa ảnh và video', 18, 2, 1, 1766700000000, 1766700000000),
  ('cat_office', 'van-phong-ban-quyen', 'Văn phòng & Bản quyền', 'Key bản quyền Windows, Office và tiện ích văn phòng', 20, 3, 1, 1766700000000, 1766700000000),
  ('cat_media', 'giai-tri-hoc-tap', 'Giải trí & Học tập', 'Gói xem phim, nghe nhạc và nền tảng học trực tuyến', 15, 4, 1, 1766700000000, 1766700000000);

INSERT OR IGNORE INTO products (
  id, category_id, slug, name, short_description, description,
  fulfillment_mode, pricing_mode, margin_pct, cost_vnd, price_vnd,
  sale_status, warranty_type, warranty_duration, warranty_terms,
  customer_input_required, customer_input_label, customer_input_placeholder,
  low_stock_threshold, sort_order, created_at, updated_at
) VALUES
  (
    'prod_chatgpt_plus', 'cat_ai', 'chatgpt-plus-1-thang-cap-san',
    'ChatGPT Plus 1 tháng (Cấp sẵn)',
    'Tài khoản riêng, nhận ngay sau khi thanh toán.',
    'Tài khoản ChatGPT Plus cấp sẵn dùng trong 30 ngày. Hệ thống xuất thông tin ngay trong trang đơn hàng sau khi xác nhận thanh toán.',
    'stock', 'fixed', NULL, 280000, 349000,
    'active', 'days', 30, 'Bảo hành đăng nhập và gói Plus trong 30 ngày. Không hỗ trợ đổi mật khẩu nếu vi phạm quy định hãng.',
    0, '', '', 5, 1, 1766700000000, 1766700000000
  ),
  (
    'prod_canva_pro_upgrade', 'cat_design', 'canva-pro-1-nam-nang-cap-chinh-chu',
    'Canva Pro 1 năm (Nâng cấp chính chủ)',
    'Nâng cấp trực tiếp trên email Canva của bạn.',
    'Gói Canva Pro 12 tháng nâng cấp chính chủ qua email cá nhân. Vui lòng nhập đúng email đang đăng ký Canva trước khi thanh toán.',
    'manual', 'fixed', NULL, 95000, 149000,
    'active', 'months', 12, 'Bảo hành duy trì gói Pro suốt 12 tháng kể từ lúc hoàn tất nâng cấp.',
    1, 'Email tài khoản Canva cần nâng cấp', 'vi-du@gmail.com', 0, 2, 1766700000000, 1766700000000
  ),
  (
    'prod_win11_pro', 'cat_office', 'windows-11-pro-retail-key',
    'Windows 11 Pro Retail Key',
    'Key bản quyền trọn đời cho 1 máy tính.',
    'Mã kích hoạt Windows 11 Pro dạng Retail. Giao key tự động qua hệ thống ngay khi thanh toán thành công.',
    'stock_then_supplier', 'auto_margin', 20, 110000, 132000,
    'active', 'lifetime', 0, 'Bảo hành kích hoạt lần đầu và hỗ trợ đổi key nếu báo lỗi khi kích hoạt trong thời gian quy định.',
    0, '', '', 5, 3, 1766700000000, 1766700000000
  ),
  (
    'prod_capcut_pro', 'cat_design', 'capcut-pro-1-thang-ncc',
    'CapCut Pro 1 tháng',
    'Tự động lấy hàng từ hệ thống nguồn ưu tiên.',
    'Tài khoản CapCut Pro thời hạn 30 ngày, hỗ trợ đầy đủ tính năng dựng video Pro trên máy tính và điện thoại.',
    'supplier', 'auto_margin', 18, 42000, 50000,
    'active', 'days', 30, 'Bảo hành 30 ngày lỗi đăng nhập hoặc mất gói Pro. Mọi yêu cầu xử lý qua ticket.',
    0, '', '', 3, 4, 1766700000000, 1766700000000
  ),
  (
    'prod_youtube_premium', 'cat_media', 'youtube-premium-3-thang',
    'YouTube Premium 3 tháng',
    'Xem không quảng cáo, phát nền và YouTube Music.',
    'Nâng cấp YouTube Premium 3 tháng cho tài khoản Google cá nhân. Admin sẽ xử lý mời nhóm ngay sau khi nhận thanh toán.',
    'manual', 'fixed', NULL, 80000, 119000,
    'active', 'months', 3, 'Bảo hành xuyên suốt 90 ngày. Không đổi nhóm Family khác trong quá trình sử dụng.',
    1, 'Email Google cần nâng cấp', 'tenban@gmail.com', 0, 5, 1766700000000, 1766700000000
  );
