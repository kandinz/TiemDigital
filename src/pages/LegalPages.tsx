/** Các trang chính sách: điều khoản, bảo mật và bảo hành. */
export function LegalPage({ section }: { section: 'terms' | 'privacy' | 'warranty' }) {
  return (
    <div className="card-surface mx-auto max-w-3xl space-y-5 p-7 sm:p-9">
      {section === 'terms' && (
        <>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            Điều khoản sử dụng &amp; Thông tin chủ quản
          </h1>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
            <strong>1. Chủ quản nền tảng:</strong> Tiệm Digital — website bán sản phẩm số và bản quyền phần mềm (cập nhật thông tin pháp nhân trước khi mở bán chính thức).
          </p>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
            <strong>2. Quyền và nghĩa vụ:</strong> Khách hàng cung cấp đúng thông tin đặt hàng (email nâng cấp chính chủ nếu có). Số dư trong tài khoản chỉ dùng mua hàng tại Tiệm Digital, không rút tiền mặt và không chuyển nhượng.
          </p>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
            <strong>3. Chính sách xử lý sự cố:</strong> Mọi trường hợp hết hàng, gián đoạn nguồn cung, chuyển khoản trễ hoặc lệch số tiền đều được ghi nhận thành ticket để quản trị viên xác minh và xử lý thủ công; hệ thống không tự động hoàn tiền.
          </p>
        </>
      )}
      {section === 'privacy' && (
        <>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            Chính sách bảo mật
          </h1>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
            Tài khoản/key đã giao, kho hàng nội bộ và thông tin kết nối hệ thống đều được mã hóa bằng AES-256-GCM trước khi lưu trữ. Ảnh bằng chứng bảo hành do khách hàng tải lên được lưu trong kho riêng tư và chỉ chủ sở hữu ticket cùng quản trị viên mới có quyền truy cập.
          </p>
        </>
      )}
      {section === 'warranty' && (
        <>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            Chính sách bảo hành &amp; Tiếp nhận khiếu nại
          </h1>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
            Thời hạn và điều kiện bảo hành được chụp cố định vào đơn hàng ngay thời điểm thanh toán, tính riêng cho từng tài khoản hoặc key đã giao.
          </p>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
            Để gửi khiếu nại, khách hàng mở trang Chi tiết đơn hàng → chọn đúng món gặp lỗi → nhấn{' '}
            <strong>Báo lỗi</strong> và đính kèm ảnh chụp màn hình nếu có. Quản trị viên sẽ kiểm tra và phản hồi trực tiếp trong ticket.
          </p>
        </>
      )}
    </div>
  );
}
