# Tài khoản mẫu và kịch bản trình diễn

Tài liệu này liệt kê 38 tài khoản mẫu, dữ liệu đi kèm và cách trình diễn LearnLoop. Toàn bộ là dữ liệu giả lập để học tập, không phản ánh người thật hay thị trường thật.

**Mật khẩu:** tất cả tài khoản dùng chung một mật khẩu, không ghi trong mã nguồn. Nếu cài bằng `npm run setup:local`, mở `.env` ở thư mục gốc và tìm dòng `LEARNLOOP_DEMO_SEED_PASSWORD=`. Nếu tự nạp dữ liệu mẫu, đó là mật khẩu bạn đã đặt (ít nhất 15 ký tự).

## 1. Bảng 38 tài khoản mẫu

Địa chỉ đều có đuôi `@example.test`. "Tổ chức" là tổ chức đang hoạt động `demo-academy-active`.

| # | Tài khoản | Tên hiển thị | Vai trò nền tảng | Vai trò trong tổ chức | Lớp và nhóm học tập |
|---:|---|---|---|---|---|
| 1 | `platform-admin@example.test` | Demo Platform Admin | Quản trị nền tảng | — | — |
| 2 | `platform-mod@example.test` | Demo Platform Moderator | Kiểm duyệt nền tảng | — | — |
| 3 | `org-admin@example.test` | Demo Org Admin | — | Quản trị tổ chức (cũng có ở tổ chức tạm ngừng) | — |
| 4 | `instructor@example.test` | Demo Instructor | — | Giảng viên | Lớp A và B; chủ nhóm học tập |
| 5 | `mentor@example.test` | Demo Mentor | — | Cố vấn | Lớp A và B; thành viên nhóm |
| 6 | `employer@example.test` | Demo Employer Reviewer | — | Nhà tuyển dụng | — |
| 7 | `group-mod@example.test` | Demo Group Moderator | — | Học viên | Điều phối viên nhóm |
| 8–17 | `learner-a01` đến `learner-a10` | Demo Learner A01–A10 | — | Học viên (`a01` cũng có ở tổ chức tạm ngừng) | `DEMO-COHORT-VISIBLE-10`: 10 người, báo cáo hiển thị |
| 18–26 | `learner-b01` đến `learner-b09` | Demo Learner B01–B09 | — | Học viên | `DEMO-COHORT-SUPPRESSED-9`: 9 người, báo cáo bị ẩn |
| 27–36 | `learner-c01` đến `learner-c10` | Demo Learner C01–C10 | — | Học viên | `DEMO-COHORT-PARTNER-10`: 10 người, cùng nhóm so sánh với lớp A |
| 37–38 | `platform-admin-2`, `platform-admin-3` | Demo Platform Admin 2, 3 | Quản trị nền tảng | — | — |

## 2. Dữ liệu đi kèm

| Dữ liệu | Tên | Dùng để làm gì |
|---|---|---|
| Tổ chức đang hoạt động | `demo-academy-active` | Nơi các vai trò trong tổ chức làm việc |
| Tổ chức tạm ngừng | `demo-academy-suspended` | Cho thấy tổ chức bị ngừng thì không dùng được, không gian cá nhân vẫn bình thường |
| Tổ chức chờ duyệt | `demo-academy-pending` | Để quản trị nền tảng duyệt |
| Nguồn thị trường | `demo-synthetic-market` | Tin tuyển dụng mẫu, có nhãn "Dữ liệu minh họa" |
| Nhóm học tập | `DEMO JavaScript Study Group` (công khai) | Đăng bài, bình luận hai cấp, kiểm duyệt |

| Khu vực | Có gì | Đăng nhập để xem |
|---|---|---|
| Thị trường công nghệ thông tin | 36 kỹ năng, 6 vai trò kèm yêu cầu kỹ năng, 26 tin mẫu, 8 báo cáo, đề xuất từ điển chờ duyệt | Tin và báo cáo: không cần đăng nhập. Từ điển kỹ năng: cần đăng nhập. Quản trị: `platform-admin` |
| Phát triển cá nhân | Hồ sơ, mục tiêu, kỹ năng, minh chứng, lộ trình, nhật ký, danh sách theo dõi, ghi nhận nhịp học | `learner-a01` đến `a04`, `learner-b01` |
| Hỗ trợ học tập | Yêu cầu ở đủ các trạng thái | Người học: `learner-a01` đến `a06`; người xử lý: `instructor`, `mentor`, `org-admin` |
| Phân tích giáo dục | Cơ cấu đào tạo, số liệu 2 tháng đã chốt, đề xuất cải tiến, mục "Bạn nói – Chúng tôi thực hiện" | `org-admin`, `instructor`; `employer` chỉ xem hai mục tổ chức đã chia sẻ |
| Cộng đồng | Nhóm công khai, cần chấp thuận và nội bộ; bài viết, bình luận, báo cáo vi phạm (khách chỉ thấy tên nhóm công khai, đăng nhập mới đọc được bài) | `learner-a02`, `mentor`, `group-mod`, `platform-mod` |
| Nhật ký kiểm toán | Hoạt động mẫu | `org-admin`, `platform-admin` |

Tài khoản như `learner-a07` để trống hồ sơ cá nhân, dùng để thử trải nghiệm của người mới.

## 3. Kịch bản trình diễn

Lần đăng nhập đầu của mỗi tài khoản có hộp chào mừng, bấm **Để sau** để đóng.

### 3.1. Tính năng chính: từ nhu cầu tuyển dụng đến lộ trình học (`learner-a01`)

| Bước | Làm | Thấy |
|---|---|---|
| 1 | Đăng nhập | Vào không gian cá nhân |
| 2 | Mở **Việc làm IT**, ở **Chế độ dữ liệu** chọn **Minh họa**, rồi tìm và lọc tin | Danh sách tin mẫu; còn tin thì có nút **Tải thêm tin tuyển dụng** |
| 3 | Mở **Danh sách theo dõi**, tạo danh sách, thêm một vai trò ở ô **Thêm vai trò hoặc kỹ năng**, tìm `Node` ở ô **Tìm việc làm để thêm** rồi thêm một tin, sau đó bấm vào từng mục đã lưu | Vai trò mở trang việc làm đã lọc; tin mở đúng trang chi tiết |
| 4 | Mở **Báo cáo thị trường** ở **Chế độ dữ liệu** chọn **Minh họa**, bấm **Diễn giải báo cáo** | Phần diễn giải theo quy tắc, có nhắc cỡ mẫu nhỏ |
| 5 | Mở **Mục tiêu nghề nghiệp**, xem hoặc thêm mục tiêu chính | Mục tiêu dùng làm cơ sở phân tích |
| 6 | Mở **Phân tích khoảng trống** | Kỹ năng còn thiếu hoặc chưa có minh chứng |
| 7 | Mở **Lộ trình học**, tạo lộ trình (có thể **Chỉnh sửa** sau đó) | Tải lại trang vẫn còn |

### 3.2. Phản hồi hạn chế danh tính: nhiều vai trò cùng tham gia

1. `learner-a01` chọn tổ chức, gửi phản hồi cho Demo Mentor.
2. `mentor` mở hàng đợi xử lý, lần lượt bấm **Nhận xử lý**, **Bắt đầu xử lý**, **Phản hồi**. Người xử lý không thấy tên người gửi.
3. `learner-a01` mở **Phản hồi của tôi**, đọc câu trả lời, chấm điểm và **Xác nhận đã giải quyết**.

### 3.3. Các tình huống lỗi nên trình diễn

| Tình huống | Làm | Thấy |
|---|---|---|
| Dữ liệu không hợp lệ | Gửi form phản hồi khi để trống | Trình duyệt chặn lại; gọi thẳng API với dữ liệu sai trả `422` |
| Không đúng quyền | Đăng nhập học viên rồi mở trang xử lý phản hồi của tổ chức | Thông báo không có quyền, API trả `403` |
| Phiên đã kết thúc | Đăng xuất rồi mở lại trang trong ứng dụng | Quay về trang đăng nhập |

### 3.4. Nếu còn thời gian

- `org-admin`: báo cáo tổng hợp; nhóm dưới 10 người bị ẩn.
- `platform-mod`: hàng đợi kiểm duyệt.
- `platform-admin`: tổ chức, người dùng, nhật ký kiểm toán.

### 3.5. Phê duyệt hai người (ba Quản trị nền tảng)

1. `platform-admin` vào **Quản trị nền tảng → Người dùng**, chọn một tài khoản người học, đề nghị cấp quyền Kiểm duyệt viên, ghi lý do (kèm số phiếu bên ngoài nếu có) và nhập lại mật khẩu.
2. `platform-admin-2` đăng nhập, ở trang **Người dùng** nhập mật khẩu dưới đề nghị đang chờ rồi bấm **Duyệt**. Đề nghị vẫn chờ vì mới có một phê duyệt.
3. `platform-admin-3` làm tương tự. Quyền có hiệu lực.

Người đề nghị không được tính là người phê duyệt. Đây là tài khoản mẫu; khi vận hành thật, ba quản trị phải là ba người khác nhau.

### 3.6. Kích hoạt nguồn dữ liệu (hai Quản trị nền tảng)

1. `platform-admin` vào **Nguồn dữ liệu IT → Đăng ký nguồn**, điền thông tin, chấm đủ 9 tiêu chí **Đạt** rồi lưu. Không có nút kích hoạt cho chính người này.
2. `platform-admin-2` mở **Rà soát** đúng nguồn đó và bấm **Chuyển sang Đã xác minh (hoạt động)**.
3. Không bấm **Đang ẩn** hay **Đã lưu trữ** trên nguồn `demo-synthetic-market`: toàn bộ tin mẫu sẽ biến mất khỏi trang công khai.

## 4. Lưu ý

- Chế độ xem giao diện mẫu (`npm run dev:mock`) dùng tài khoản giả lưu trong trình duyệt, khác với 38 tài khoản trong cơ sở dữ liệu.
- Chỉ nạp dữ liệu mẫu trên máy cá nhân, không dùng cho môi trường chính thức.
