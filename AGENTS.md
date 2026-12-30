# Tiệm Digital — Project Rules

- **Phạm vi dự án:** Đây là dự án cá nhân (`TiemDigital`). KHÔNG tạo task trên Azure DevOps (ADO) và KHÔNG ghi vào `Log Tasks Daily.md`.
- **Tài liệu:** Bắt đầu từ `README.md`. Thiết kế ở `docs/specs/2026-12-26-tiem-digital-v2-design.md`, endpoint ở `docs/api.md`, deploy và sự cố ở `docs/van-hanh.md`. Đổi endpoint, bảng, secret, lịch cron hoặc luồng nghiệp vụ thì sửa tài liệu tương ứng trong cùng commit.
- **Database:** Sửa `workers/db/schema.sql` thì tạo kèm file trong `workers/db/migrations/`. `npm run deploy` không tự chạy các file này; phải sao lưu rồi chạy trước khi deploy, theo `docs/van-hanh.md`.
- **Repo công khai:** Không ghi secret, dữ liệu khách hoặc chi tiết lỗ hổng chưa vá vào code, tài liệu hay commit.

## Tự động Push code lên Git sau khi code xong

Sau mỗi tác vụ có thay đổi code, tài liệu hoặc cấu hình trong dự án này:

1. **Kiểm tra trước khi push:** Sau khi hoàn tất toàn bộ thay đổi code, chạy `npm run typecheck && npm test && npm run build`.
2. **Chỉ push khi pass:** CHỈ commit và push khi cả 3 bước (`typecheck`, `test`, `build`) đều chạy thành công (exit code `0`). Nếu có lỗi, dừng lại, báo lỗi (hoặc sửa rồi kiểm tra lại nếu còn trong phạm vi task) và tuyệt đối KHÔNG push code lỗi.
3. **Kiểm tra an toàn file staged:** Chạy `git status --short` trước khi commit để đảm bảo KHÔNG stage nhầm file bí mật hoặc file tạm (`.env`, `.dev.vars`, `apps/backend/.env`, `dist/`, `node_modules/`, ảnh chụp màn hình...).
4. **Commit & Push:** Tạo commit rõ nghĩa theo chuẩn Conventional Commits (`feat(...)`, `fix(...)`, `chore(...)`, `refactor(...)`, `docs(...)`...) rồi chạy `git push origin <current-branch>`. Tuyệt đối KHÔNG dùng `--force` trừ khi người dùng yêu cầu rõ ràng.
5. **Tự động deploy Worker khi sửa backend:** Nếu tác vụ có chỉnh sửa code backend Worker (`workers/**` hoặc `wrangler.worker.jsonc`), sau khi `git push` thành công, chạy thêm `npm run deploy -- --env=production` để đồng bộ Worker `tiemdigital-v2-production` với Cloudflare Pages (trừ khi người dùng yêu cầu rõ chưa deploy).
6. **Báo cáo:** Sau khi push (và deploy nếu có) xong, thông báo ngắn gọn tên branch, commit hash, trạng thái deploy Worker và tóm tắt thay đổi.
7. **Ngoại lệ:**
   - Bỏ qua commit/push/deploy với các yêu cầu chỉ đọc (hỏi đáp, phân tích, review code) hoặc khi người dùng yêu cầu rõ ràng chưa push/deploy.
   - Nếu `git push` bị từ chối bởi remote (conflict, divergence, lỗi xác thực, branch protection), dừng lại ngay và báo nguyên văn lỗi cho người dùng — KHÔNG tự ý force-push.
