# LearnLoop

> **HỌC TẬP THÔNG MINH**
>
> **VỮNG BƯỚC HÀNH TRÌNH**

LearnLoop là nền tảng hỗ trợ người học công nghệ thông tin tìm hiểu nhu cầu tuyển dụng, xây dựng hồ sơ kỹ năng có minh chứng, lập kế hoạch học tập và trao đổi trong cộng đồng. Nền tảng cũng hỗ trợ giảng viên, cố vấn, đơn vị đào tạo và nhà tuyển dụng phối hợp trong phạm vi quyền hạn phù hợp.

LearnLoop có không gian cá nhân và không gian riêng cho từng tổ chức. Người dùng có thể chuyển đổi giữa các không gian mà không làm lẫn dữ liệu của cá nhân và tổ chức.

Dự án phân biệt rõ hai loại dữ liệu:

- **Dữ liệu mẫu:** dùng để trải nghiệm và kiểm tra các chức năng của sản phẩm.
- **Dữ liệu thị trường:** được lấy từ các nguồn công khai. Dữ liệu luôn đi kèm thông tin nguồn; khi nguồn bên ngoài gặp lỗi, hệ thống không tự ý thay dữ liệu thật bằng dữ liệu mẫu.

---

## Mục lục

1. [Các chức năng chính](#1-các-chức-năng-chính)
2. [Yêu cầu trước khi cài đặt](#2-yêu-cầu-trước-khi-cài-đặt)
3. [Cài đặt và chạy bản trải nghiệm](#3-cài-đặt-và-chạy-bản-trải-nghiệm)
4. [Đăng nhập bằng tài khoản mẫu](#4-đăng-nhập-bằng-tài-khoản-mẫu)
5. [Cài đặt bằng MySQL có sẵn](#5-cài-đặt-bằng-mysql-có-sẵn)
6. [Cấu hình ứng dụng](#6-cấu-hình-ứng-dụng)
7. [Chạy riêng từng phần của ứng dụng](#7-chạy-riêng-từng-phần-của-ứng-dụng)
8. [Dữ liệu thị trường](#8-dữ-liệu-thị-trường)
9. [Kiểm tra và tạo bản đóng gói](#9-kiểm-tra-và-tạo-bản-đóng-gói)
10. [Quản lý cơ sở dữ liệu và dừng ứng dụng](#10-quản-lý-cơ-sở-dữ-liệu-và-dừng-ứng-dụng)
11. [Xử lý một số vấn đề thường gặp](#11-xử-lý-một-số-vấn-đề-thường-gặp)
12. [Công nghệ sử dụng](#12-công-nghệ-sử-dụng)
13. [Triển khai và tài liệu tham khảo](#13-triển-khai-và-tài-liệu-tham-khảo)

---

## 1. Các chức năng chính

| Nhóm chức năng | Người dùng có thể làm gì? |
|---|---|
| **Tài khoản và tổ chức** | Đăng ký, đăng nhập, khôi phục và đổi mật khẩu, tự đóng tài khoản, sử dụng không gian cá nhân và tham gia nhiều tổ chức. Mỗi tổ chức có phạm vi dữ liệu và quyền truy cập riêng. |
| **Thị trường việc làm công nghệ thông tin** | Tìm hiểu tin tuyển dụng, xem báo cáo thị trường, tra cứu nghề nghiệp và kỹ năng, lưu tin tuyển dụng cần theo dõi. Người có quyền quản trị có thể nhập tệp CSV (bảng dữ liệu dạng văn bản, tối đa 5 MB và 5.000 dòng; vai trò và kỹ năng trong tệp được đối chiếu với danh mục đã duyệt; tên doanh nghiệp là cột không bắt buộc; người nhập phải tự chọn nguồn Thực tế hoặc Demo) và quản lý các nguồn dữ liệu. Muốn kích hoạt một nguồn mới, một quản trị đăng ký và chấm đủ 9 tiêu chí, rồi **một quản trị khác** bấm kích hoạt. |
| **Phát triển cá nhân** | Tạo hồ sơ kỹ năng, đặt mục tiêu nghề nghiệp, xem khoảng cách giữa kỹ năng hiện có và kỹ năng cần có, xây dựng lộ trình học tập, làm bài đánh giá và gửi minh chứng năng lực. Người học chọn riêng phạm vi hiển thị cho tiêu đề và phần giới thiệu; thành viên chung nhóm học tập bấm vào tên để xem hồ sơ. Với minh chứng là đường dẫn bên ngoài, người học tự quản lý quyền truy cập đường dẫn đó. |
| **Hỗ trợ học tập** | Theo dõi quá trình học, gửi câu hỏi hoặc yêu cầu hỗ trợ, tiếp nhận phản hồi từ giảng viên và cố vấn. Việc truy cập thông tin nhạy cảm cần có sự cho phép phù hợp và được ghi nhận. |
| **Phân tích giáo dục** | Xem báo cáo tổng hợp về lớp học và chương trình đào tạo, quản lý cơ cấu đào tạo, gửi đề xuất cải tiến và theo dõi kết quả phản hồi của đơn vị. Báo cáo chỉ hiển thị khi nhóm có ít nhất 10 người học, nhằm hạn chế việc nhận diện từng cá nhân từ dữ liệu tổng hợp. |
| **Cộng đồng học tập** | Khách chưa đăng nhập xem được danh sách nhóm công khai; đọc bài và tham gia thì cần đăng nhập. Tạo và tham gia nhóm học tập công khai, nhóm cần được chấp thuận hoặc nhóm nội bộ tổ chức (khi tham gia phải đánh dấu đồng ý Quy ước cộng đồng); đăng bài, đặt câu hỏi, trả lời, bình luận theo hai cấp, bày tỏ cảm xúc, báo cáo nội dung, kiểm duyệt. Người viết sửa hoặc xóa được bài của mình; chủ nhóm mời người khác làm chủ, đưa ra khỏi nhóm hoặc chặn thành viên, lưu trữ và khôi phục nhóm. |
| **Hướng dẫn sử dụng** | Nhận hướng dẫn khi bắt đầu sử dụng và xem lại hướng dẫn tại trang `/help`. |
| **Hỗ trợ trí tuệ nhân tạo** | Quản trị viên nền tảng có thể bật Ollama trên máy cá nhân để được gợi ý cách phân loại thuật ngữ kỹ năng mới. Nếu không bật hoặc AI không sẵn sàng, việc phân loại vẫn làm bằng tay. Các phần khác không dùng mô hình ngôn ngữ. |

### Tính năng chính: từ nhu cầu tuyển dụng đến lộ trình học

Đây là luồng quan trọng nhất của LearnLoop, nối các phần trên thành một hành trình:

1. Xem tin tuyển dụng và báo cáo thị trường.
2. Trong danh sách theo dõi, chọn vai trò hoặc kỹ năng ở ô **Thêm vai trò hoặc kỹ năng**, hoặc tìm một tin ở ô **Tìm việc làm để thêm**; bấm vào mục đã lưu để xem việc làm liên quan hoặc chi tiết tin.
3. Đặt mục tiêu nghề nghiệp.
4. Xem kỹ năng còn thiếu hoặc chưa có minh chứng so với mục tiêu.
5. Lập lộ trình học và thêm các mốc cần đạt.

Cách trình diễn luồng này từng bước, cùng các tình huống lỗi, có trong [tài liệu tài khoản mẫu](docs/testing/demo-accounts-matrix.md#3-kịch-bản-trình-diễn).

### Cấu trúc thư mục chính

```text
LearnLoop/
├── backend/       # Mã nguồn xử lý nghiệp vụ và cung cấp dữ liệu cho ứng dụng
├── frontend/      # Mã nguồn giao diện web
├── db/
│   ├── migrations/  # Các tệp cập nhật cấu trúc cơ sở dữ liệu
│   ├── provision/   # Các tệp thiết lập tài khoản và quyền cơ sở dữ liệu
│   └── seeds/       # Các tệp tạo dữ liệu mẫu
├── scripts/       # Công cụ cài đặt, khởi chạy và hỗ trợ vận hành
├── shared/        # Dữ liệu kiểm thử dùng chung cho hai phần của ứng dụng
├── docs/          # Tài liệu hướng dẫn và tài liệu kỹ thuật
├── .env.example   # Mẫu cấu hình chung
└── README.md      # Tài liệu hướng dẫn chính của dự án
```

---

## 2. Yêu cầu trước khi cài đặt

| Phần mềm | Yêu cầu | Khi nào cần? |
|---|---|---|
| **Node.js** | Phiên bản 24 trở lên | Bắt buộc để cài đặt và chạy ứng dụng. |
| **npm** | Được cài kèm Node.js | Bắt buộc để cài các thư viện và chạy lệnh của dự án. |
| **MySQL** | Phiên bản 8.0 trở lên | Bắt buộc. Công cụ cài đặt của LearnLoop có thể tạo một máy chủ MySQL riêng cho dự án. |
| **OpenSSL** | Có sẵn trong hệ thống hoặc đi kèm Git for Windows | Dùng để tạo chứng chỉ bảo mật cho MySQL khi cài đặt môi trường riêng. |
| **Chrome hoặc Microsoft Edge** | Phiên bản hiện hành | Dùng để mở và trải nghiệm ứng dụng. |
| **Mailpit** | Không bắt buộc | Chỉ cần khi muốn thử đăng ký tài khoản mới hoặc khôi phục mật khẩu bằng thư điện tử trên máy cá nhân. |
| **Ollama** | Không bắt buộc | Chỉ cần khi muốn bật gợi ý phân loại thuật ngữ bằng mô hình AI chạy trên máy cá nhân (xem Mục 6). |

Kiểm tra các công cụ đã cài trong cửa sổ dòng lệnh:

```bash
node -v
npm -v
mysql --version
```

Không sao chép thư mục `node_modules` từ máy khác. Hãy cài các thư viện trực tiếp trên máy đang sử dụng.

---

## 3. Cài đặt và chạy bản trải nghiệm

Đây là cách đơn giản nhất để cài LearnLoop trên máy cá nhân và trải nghiệm sản phẩm với dữ liệu mẫu. Quy trình `setup:local` hiện đã được kiểm chứng trên Windows 11; chưa có kết quả kiểm thử tương đương trên macOS và Linux.

### Bước 1. Tải mã nguồn về máy

Mở cửa sổ dòng lệnh và chạy:

```bash
git clone https://github.com/chivy100/LearnLoop.git
cd LearnLoop
```

### Bước 2. Cài đặt các thư viện cần thiết

Thực hiện tại thư mục gốc `LearnLoop/`:

```bash
npm install
```

Lệnh này cài đặt các thư viện cần thiết cho cả phần xử lý phía máy chủ và giao diện web. Bạn không cần vào từng thư mục con để cài riêng.

### Bước 3. Tạo cơ sở dữ liệu và nạp dữ liệu mẫu

Thực hiện tại thư mục gốc `LearnLoop/`:

```bash
npm run setup:local
```

Lệnh này tự động chuẩn bị một môi trường MySQL riêng cho LearnLoop. Quá trình bao gồm:

1. Tạo chứng chỉ bảo mật cần thiết.
2. Tạo một máy chủ MySQL riêng cho dự án, không sử dụng hay thay đổi dữ liệu trong cơ sở dữ liệu MySQL khác trên máy.
3. Tạo cơ sở dữ liệu và các tài khoản kết nối với quyền phù hợp.
4. Tạo tệp cấu hình `.env` ở thư mục gốc `LearnLoop/`, trong đó có các khóa bảo mật và mật khẩu tài khoản mẫu được tạo riêng cho máy của bạn.
5. Tạo các bảng và cấu trúc dữ liệu cần thiết.
6. Nạp dữ liệu mẫu cùng 38 tài khoản để bạn có thể đăng nhập và trải nghiệm.

**Một số lưu ý trước khi chạy:**

- Công cụ cài đặt sẽ dừng nếu phát hiện tệp `.env` ở thư mục gốc đã tồn tại. Việc này nhằm tránh ghi đè cấu hình cũ. Nếu gặp trường hợp này, hãy kiểm tra và sao lưu cấu hình hiện có trước khi tiếp tục.
- Nếu cổng MySQL mặc định `3306` đang được sử dụng, hãy chọn một cổng khác còn trống. Không chọn cổng đang được một ứng dụng hoặc cơ sở dữ liệu khác sử dụng. Ví dụ dưới đây chỉ dùng khi bạn đã xác nhận cổng `3309` còn trống:

  ```bash
  npm run setup:local -- --port 3309
  ```

- Nếu thư mục người dùng trên Windows có dấu tiếng Việt và công cụ MySQL hoặc OpenSSL gặp lỗi đường dẫn, hãy chỉ định một thư mục không dấu. Ví dụ:

  ```powershell
  npm run setup:local -- --port 3309 --dir C:\learnloop-db
  ```

- Nếu MySQL hoặc OpenSSL được cài ở vị trí riêng, có thể cần khai báo đường dẫn chương trình theo hướng dẫn trong thông báo lỗi.
- Sau khi hoàn thành bước này, hệ thống đã có tài khoản quản trị và các tài khoản mẫu. **Không cần tạo thêm tài khoản quản trị hoặc nạp dữ liệu mẫu lần nữa.**

### Bước 4. Khởi chạy ứng dụng

Thực hiện tại thư mục gốc `LearnLoop/`:

```bash
npm run dev
```

Lệnh này khởi chạy đồng thời hai phần:

- Phần xử lý phía máy chủ: `http://127.0.0.1:3000`
- Giao diện web: `http://127.0.0.1:5173`

Giao diện web sẽ tự kết nối đến phần xử lý phía máy chủ thông qua cấu hình có sẵn.

**Lưu ý:** Lệnh `npm run dev` chỉ khởi chạy ứng dụng. Lệnh này không tạo cơ sở dữ liệu, không tạo các bảng và không nạp dữ liệu mẫu. Bạn phải hoàn thành Bước 3 hoặc chuẩn bị cơ sở dữ liệu theo Mục 5 trước.

### Bước 5. Mở LearnLoop

Mở trình duyệt và truy cập:

**http://127.0.0.1:5173**

Bạn có thể đăng nhập bằng một trong các tài khoản mẫu ở Mục 4.

**Lưu ý về trang thị trường:** trang **Việc làm IT** và **Báo cáo thị trường** mặc định hiển thị dữ liệu **Thực tế**. Ngay sau khi cài đặt chưa có dữ liệu thực tế nên danh sách sẽ trống. Hãy chọn **Minh họa** ở mục **Chế độ dữ liệu** để xem 26 tin mẫu, hoặc đồng bộ dữ liệu thật theo Mục 8.

Nếu muốn kiểm tra riêng phần xử lý phía máy chủ, mở địa chỉ `http://127.0.0.1:3000/api/v1/healthz`. Địa chỉ này dùng để kiểm tra máy chủ có đang hoạt động hay không; người dùng thông thường không cần truy cập.

---

## 4. Đăng nhập bằng tài khoản mẫu

Khi cài đặt theo Mục 3, LearnLoop tạo sẵn **38 tài khoản mẫu thuộc 8 nhóm vai trò**. Các địa chỉ có đuôi `@example.test` chỉ dùng để đăng nhập vào môi trường trải nghiệm, không phải địa chỉ thư điện tử thật.

Tất cả tài khoản mẫu dùng chung một mật khẩu. Cách lấy mật khẩu tùy thuộc vào cách bạn cài đặt LearnLoop:

### Trường hợp 1. Cài đặt nhanh theo Mục 3

Khi chạy `npm run setup:local`, LearnLoop tự tạo mật khẩu dùng chung và lưu trong tệp `.env` ở thư mục gốc trên máy của bạn. Bạn không cần tự đặt mật khẩu hoặc chạy thêm lệnh nạp dữ liệu mẫu.

Để xem mật khẩu:

1. Mở thư mục LearnLoop trên máy.
2. Mở tệp `.env` ở thư mục gốc bằng Notepad hoặc trình soạn thảo văn bản.
3. Tìm dòng `LEARNLOOP_DEMO_SEED_PASSWORD=`.
4. Sao chép phần nằm sau dấu `=`. Đó là mật khẩu đăng nhập cho tất cả tài khoản mẫu.

### Trường hợp 2. Cài đặt bằng MySQL có sẵn và tự nạp dữ liệu mẫu

Nếu bạn làm theo Mục 5, Cách B, bạn cần tự chọn mật khẩu trước khi nạp dữ liệu mẫu. Mật khẩu phải có ít nhất 15 ký tự. Thay phần minh họa trong lệnh dưới đây bằng mật khẩu do bạn chọn.

Trên Windows PowerShell, thực hiện tại thư mục `backend/`:

```powershell
$env:LEARNLOOP_DEMO_SEED_PASSWORD = "MatKhauBanTuChonItNhat15KyTu"
npm run db:seed:demo
```

Trên macOS hoặc Linux, thực hiện tại thư mục `backend/`:

```bash
LEARNLOOP_DEMO_SEED_PASSWORD="MatKhauBanTuChonItNhat15KyTu" npm run db:seed:demo
```

Dòng đầu tiên đặt mật khẩu mà bạn chọn cho các tài khoản mẫu; dòng thứ hai nạp dữ liệu mẫu vào cơ sở dữ liệu `learnloop_dev`. Lệnh này không tự nghĩ ra mật khẩu cho bạn. Hãy thay nội dung minh họa bằng mật khẩu riêng của môi trường trải nghiệm.

**Lưu ý:** Không chạy cách nạp dữ liệu mẫu ở Trường hợp 2 nếu bạn đã cài đặt nhanh theo Mục 3, vì quy trình đó đã nạp sẵn 38 tài khoản. Chỉ sử dụng mật khẩu mẫu trong môi trường trải nghiệm trên máy cá nhân, không dùng cho môi trường vận hành chính thức.

### Các tài khoản mẫu tiêu biểu

| Vai trò | Tài khoản đăng nhập | Có thể trải nghiệm |
|---|---|---|
| Quản trị nền tảng | `platform-admin@example.test` | Quản lý tổ chức, người dùng, quyền quản trị, nguồn dữ liệu và nhật ký hoạt động. |
| Quản trị nền tảng thứ hai và thứ ba | `platform-admin-2@example.test`, `platform-admin-3@example.test` | Cùng quyền với tài khoản trên, dùng để trình diễn phê duyệt hai người. |
| Kiểm duyệt viên nền tảng | `platform-mod@example.test` | Xem và xử lý các nội dung được chuyển lên cấp kiểm duyệt nền tảng. |
| Quản trị tổ chức | `org-admin@example.test` | Quản lý thành viên, chương trình đào tạo, báo cáo tổng hợp và đề xuất cải tiến. |
| Giảng viên | `instructor@example.test` | Theo dõi lớp được phân công, xem minh chứng học tập và tham gia nhóm học tập. |
| Cố vấn | `mentor@example.test` | Tiếp nhận phản hồi và hỗ trợ người học trong phạm vi được phân công. |
| Nhà tuyển dụng | `employer@example.test` | Xem những thông tin tổng hợp mà tổ chức đã cho phép chia sẻ. |
| Điều phối viên nhóm | `group-mod@example.test` | Kiểm duyệt nội dung trong nhóm học tập được phân công. |
| Học viên | `learner-a01@example.test` đến `learner-a10@example.test` | Trải nghiệm hồ sơ kỹ năng, hoạt động học tập và báo cáo tổng hợp của nhóm đủ số lượng. |

Ngoài ra, dữ liệu mẫu có hai nhóm học viên khác để minh họa cách hệ thống bảo vệ quyền riêng tư: nhóm có 9 người sẽ không hiển thị báo cáo tổng hợp; nhóm có 10 người có thể được dùng trong báo cáo so sánh khi đủ điều kiện.

Danh sách chi tiết các tài khoản và dữ liệu mẫu được trình bày tại [tài liệu tài khoản mẫu](docs/testing/demo-accounts-matrix.md).

### Muốn thử đăng ký một tài khoản mới?

Môi trường tạo bằng `npm run setup:local` đã được cấu hình để sử dụng Mailpit, nhưng Mailpit không tự khởi chạy cùng LearnLoop. Nếu muốn thử đăng ký hoặc khôi phục mật khẩu bằng thư điện tử:

1. Tải Mailpit từ trang chính thức `https://mailpit.axllent.org`, rồi chạy chương trình `mailpit` trong một cửa sổ dòng lệnh riêng và để cửa sổ đó mở.
2. Thực hiện đăng ký hoặc yêu cầu khôi phục mật khẩu trong LearnLoop.
3. Mở `http://127.0.0.1:8025` để xem thư điện tử thử nghiệm.

Nếu chỉ muốn trải nghiệm sản phẩm, bạn có thể dùng các tài khoản mẫu và không cần cài Mailpit.

### Muốn gửi thư thật đến hộp thư của bạn?

Phần này dùng Gmail làm ví dụ. Nhà cung cấp khác cũng được, miễn là họ cho gửi thư qua SMTP.

1. Đăng nhập `https://myaccount.google.com`, mở mục **Bảo mật** và bật **Xác minh 2 bước**.
2. Tìm **Mật khẩu ứng dụng**, đặt tên (ví dụ `LearnLoop`) rồi tạo. Sao chép 16 ký tự, bỏ dấu cách. Đây không phải mật khẩu đăng nhập Gmail.
3. Mở tệp `.env` ở thư mục gốc và sửa các dòng sau. Không gửi tệp này hay mật khẩu ứng dụng cho người khác.

```text
MAIL_TRANSPORT_MODE=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURITY=starttls
SMTP_USER=dia-chi-cua-ban@gmail.com
SMTP_PASSWORD=mat-khau-ung-dung-16-ky-tu
MAIL_FROM_ADDRESS=dia-chi-cua-ban@gmail.com
MAIL_FROM_NAME=LearnLoop
PUBLIC_APP_URL=http://127.0.0.1:5173
MAIL_ALLOW_LOOPBACK_LINKS=true
```

4. Gửi một thư kiểm tra:

```powershell
npm run mail:check --prefix backend -- dia-chi-nhan@example.com
```

5. Khởi động lại `npm run dev`.

Liên kết trong thư trỏ về `127.0.0.1`, nên chỉ mở được trên chính máy đang chạy LearnLoop. Các tài khoản mẫu dùng địa chỉ không có thật, vì vậy đừng yêu cầu gửi thư cho chúng.

---

## 5. Cài đặt bằng MySQL có sẵn

Chỉ sử dụng mục này khi bạn muốn kết nối LearnLoop với một máy chủ MySQL đã có sẵn hoặc muốn tạo một cơ sở dữ liệu riêng không chứa dữ liệu mẫu. Nếu mục tiêu của bạn chỉ là trải nghiệm LearnLoop trên máy cá nhân, hãy dùng cách cài đặt ở Mục 3 và bỏ qua phần này.

Việc cài đặt theo cách này cần người có quyền quản trị MySQL thực hiện một số bước chuẩn bị. Hệ thống sử dụng hai tài khoản cơ sở dữ liệu riêng biệt:

- Tài khoản chạy ứng dụng: chỉ có quyền đọc và ghi dữ liệu nghiệp vụ.
- Tài khoản cập nhật cấu trúc cơ sở dữ liệu: chỉ được cấp quyền cần thiết trong lúc cài đặt hoặc cập nhật cấu trúc.

Hai tài khoản cần có mật khẩu riêng và kết nối bảo mật bằng TLS. Không dùng tài khoản quản trị MySQL toàn quyền để chạy ứng dụng thường ngày.

### Bước 1. Chuẩn bị MySQL và chứng chỉ bảo mật

Người quản trị MySQL đăng nhập vào MySQL (`mysql -u root -p`) và chạy các câu lệnh sau. Thay hai mật khẩu minh họa bằng mật khẩu do bạn chọn:

```sql
CREATE DATABASE learnloop_dev CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'learnloop_app'@'localhost' IDENTIFIED BY 'MatKhauUngDung' REQUIRE SSL;
CREATE USER 'learnloop_migrator'@'localhost' IDENTIFIED BY 'MatKhauCapNhatCauTruc' REQUIRE SSL;
```

Cần giữ đúng tên hai tài khoản và phần `@'localhost'`, vì các bước cấp quyền bên dưới dùng đúng tên này.

Nếu MySQL chưa có chứng chỉ TLS phù hợp, có thể tạo chứng chỉ bằng OpenSSL. Các lệnh dưới đây dành cho người đã quen thao tác quản trị máy chủ và cần chạy trong môi trường có OpenSSL:

```bash
export MSYS_NO_PATHCONV=1   # Chỉ cần khi dùng Git Bash trên Windows
openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=learnloop-ca" -keyout ca-key.pem -out ca.pem
openssl req -newkey rsa:2048 -nodes -subj "/CN=learnloop-db.local" -keyout server-key.pem -out server.csr
printf "subjectAltName=DNS:learnloop-db.local" > san.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -days 825 -extfile san.ext -out server-cert.pem
```

Sau khi tạo, cấu hình MySQL sử dụng các chứng chỉ tương ứng rồi khởi động lại dịch vụ MySQL. **Không đặt các tệp khóa bí mật trong thư mục Git hoặc đưa chúng lên kho mã nguồn.**

### Bước 2. Tạo tệp cấu hình

Tại thư mục gốc `LearnLoop/`, sao chép tệp mẫu `.env.example` để tạo `.env`.

Trên Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Trên macOS hoặc Linux:

```bash
cp .env.example .env
```

Mở `.env` ở thư mục gốc và điền thông tin kết nối MySQL, gồm địa chỉ máy chủ, cổng, tên cơ sở dữ liệu, tên tài khoản, mật khẩu và đường dẫn chứng chỉ bảo mật.

Cần khai báo riêng thông tin của tài khoản dùng để cập nhật cấu trúc cơ sở dữ liệu. Đồng thời, tạo hai khóa bí mật ngẫu nhiên khác nhau cho `JWT_SIGNING_SECRET` và `SUPPORT_SENDER_REF_KEY`. Để tạo mỗi khóa, chạy lệnh sau hai lần và dùng một kết quả riêng cho từng biến:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Không dùng chung hai khóa và không chia sẻ chúng công khai.

Nếu máy chủ MySQL không dùng cổng `3307` (tệp `.env.example` đang để cổng mặc định `3306`), cấu hình thêm `LEARNLOOP_LOCAL_SERVER_UUID` bằng mã máy chủ lấy từ chính máy chủ MySQL đó thông qua câu lệnh:

```sql
SELECT @@server_uuid;
```

### Bước 3. Cập nhật cấu trúc cơ sở dữ liệu và cấp quyền

Việc này làm theo **hai đợt**, theo đúng thứ tự: đợt `g5-foundation` tạo các bảng nền, đợt `g6-domain` tạo phần còn lại. Mỗi đợt gồm ba việc: cấp quyền tạm, chạy cập nhật, rồi thu hồi quyền.

1. **Xem câu lệnh cấp quyền của đợt 1.** Thực hiện tại thư mục gốc `LearnLoop/`:

   ```bash
   node scripts/uat.mjs migrator-grants g5-foundation
   ```

   Lệnh này chỉ in ra các câu lệnh `GRANT`, không tự thay đổi cơ sở dữ liệu. Người quản trị MySQL chép các câu lệnh đó vào MySQL và chạy.

2. **Chạy cập nhật đợt 1:**

   ```bash
   npm run migrate -- --database learnloop_dev --profile g5-foundation --apply --confirm-database learnloop_dev
   ```

3. **Thu hồi quyền tạm** (chạy trong MySQL):

   ```sql
   REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'learnloop_migrator'@'localhost';
   ```

4. **Làm lại ba việc trên cho đợt 2**, thay `g5-foundation` bằng `g6-domain` trong cả hai lệnh.

5. **Cấp quyền cho tài khoản chạy ứng dụng.** Thực hiện tại thư mục gốc:

   ```bash
   mysql -u root -p learnloop_dev -e "source db/provision/03_app_grants.sql"
   mysql -u root -p learnloop_dev -e "source db/provision/04_support_identity_boundary.sql"
   ```

   > **Lưu ý khi nâng cấp database đã tạo trước đó:** `db/provision/03_app_grants.sql` có quyền `DELETE` phạm vi riêng trên bảng `learnloop_dev.job_posting_skills` để đồng bộ thị trường xóa các kỹ năng lỗi thời của tin tuyển dụng. Khi nâng cấp môi trường có sẵn, người dùng cài theo Mục 3 chỉ cần chạy `npm run migrate`; với MySQL tự quản lý, người quản trị cần áp dụng lại `03_app_grants.sql` hoặc cấp riêng `GRANT SELECT, INSERT, DELETE ON learnloop_dev.job_posting_skills TO 'learnloop_app'@'localhost';`.

6. **Kiểm tra kết nối.** Tại thư mục `backend/`:

   ```bash
   npm run db:status
   ```

   Kết quả cần cho biết đã kết nối được cơ sở dữ liệu.

Chỉ chạy các lệnh cập nhật khi bạn đã xác nhận đúng máy chủ và đúng tên cơ sở dữ liệu. Muốn xem trước kế hoạch mà chưa thay đổi gì, bỏ hai tùy chọn `--apply` và `--confirm-database learnloop_dev`.

### Bước 4. Chọn cách tạo tài khoản ban đầu

Chọn **một trong hai cách** dưới đây. Không cần thực hiện cả hai nếu không có mục đích rõ ràng.

#### Cách A — Tạo tài khoản quản trị của riêng bạn

Dùng cách này khi cơ sở dữ liệu mới chưa có dữ liệu mẫu và bạn muốn tự tạo tài khoản quản trị nền tảng đầu tiên.

Tại thư mục `backend/`, chạy:

```powershell
node --env-file=../.env src/cli/bootstrap-admin.js
```

Làm theo yêu cầu trên màn hình để nhập tên hiển thị, địa chỉ thư điện tử, lý do tạo tài khoản, chuỗi xác nhận và mật khẩu. Mật khẩu phải dài từ 15 đến 128 ký tự. Lệnh này chỉ dùng được trong môi trường phát triển với cơ sở dữ liệu `learnloop_dev` và chỉ thực hiện thành công một lần khi cơ sở dữ liệu chưa từng có tài khoản quản trị nền tảng.

Khi được yêu cầu, nhập chính xác chuỗi xác nhận sau:

```text
CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP
```

#### Cách B — Tạo tài khoản mẫu và đặt mật khẩu dùng chung

Dùng cách này nếu bạn muốn tạo 38 tài khoản mẫu để trải nghiệm. Việc này không tự diễn ra khi khởi chạy ứng dụng; bạn phải chủ động thực hiện.

Trước khi nạp dữ liệu, hãy tự chọn **một mật khẩu dùng chung cho tất cả tài khoản mẫu**. Mật khẩu phải có ít nhất 15 ký tự. Sau khi hoàn tất, bạn dùng cùng mật khẩu này để đăng nhập các tài khoản mẫu được liệt kê ở Mục 4.

Trên Windows PowerShell, thực hiện tại thư mục `backend/`:

```powershell
$env:LEARNLOOP_DEMO_SEED_PASSWORD = "NhapMatKhauDemoItNhat15KyTu"
npm run db:seed:demo
```

Trên macOS hoặc Linux, thực hiện tại thư mục `backend/`:

```bash
LEARNLOOP_DEMO_SEED_PASSWORD="NhapMatKhauDemoItNhat15KyTu" npm run db:seed:demo
```

Thay `NhapMatKhauDemoItNhat15KyTu` bằng mật khẩu do bạn tự chọn. Đây chỉ là nội dung minh họa, không phải mật khẩu thật.

Lệnh sẽ tạo dữ liệu mẫu trong cơ sở dữ liệu `learnloop_dev`. Có thể chạy lại mà không tạo trùng dữ liệu. Chỉ sử dụng trong môi trường phát triển. Lệnh bị chặn ở môi trường thử nghiệm trước khi phát hành, môi trường vận hành chính thức hoặc khi tên cơ sở dữ liệu không đúng `learnloop_dev`.

**Lưu ý:** Nếu đã nạp dữ liệu mẫu, cơ sở dữ liệu đã có tài khoản quản trị `platform-admin@example.test`; không chạy thêm lệnh tạo quản trị viên ban đầu. Nếu đã tạo tài khoản quản trị riêng trước, việc nạp dữ liệu mẫu có thể tạo thêm tài khoản quản trị mẫu.

#### Thêm Quản trị nền tảng thứ hai và thứ ba

Một số việc cần hai Quản trị nền tảng khác nhau phê duyệt. Ví dụ, muốn cấp quyền Kiểm duyệt nền tảng thì hệ thống cần có ít nhất **ba** Quản trị nền tảng: một người đề nghị và hai người khác duyệt. Riêng tạo tổ chức và gán Quản trị tổ chức thì một Quản trị nền tảng là đủ.

Không có lệnh tạo thẳng tài khoản quản trị thứ hai. Dữ liệu mẫu đã có sẵn ba Quản trị nền tảng. Cách dưới đây dùng cho hệ thống tự cài, khi mới có một hoặc hai Quản trị nền tảng, mỗi lần làm cho một người:

1. Người được đề nghị tự đăng ký tài khoản trên web và xác minh email.
2. Một Quản trị nền tảng vào **Quản trị nền tảng → Người dùng**, chọn tài khoản đó, gửi đề nghị cấp quyền Quản trị, ghi lý do (kèm số phiếu bên ngoài nếu có) và nhập lại mật khẩu.
3. Người vận hành máy chủ (không phải người đề nghị hay người được đề nghị) mở cửa sổ dòng lệnh tại thư mục `backend/` và chạy:

```powershell
node --env-file=../.env src/cli/platform-operator.js
```

4. Nhập số đề nghị (hiện trên đề nghị đang chờ ở trang **Quản trị nền tảng → Người dùng**). Lệnh in ra tài khoản được đề nghị để đối chiếu; sau đó nhập tên người vận hành, nơi lưu hồ sơ xác minh và chuỗi `CONFIRM_OPERATOR_APPROVAL`.

Khi đã có từ ba Quản trị nền tảng, lệnh này không còn duyệt được đề nghị nào; các Quản trị tự phê duyệt cho nhau trên giao diện. Lệnh chỉ chạy trong môi trường phát triển với cơ sở dữ liệu `learnloop_dev` và cần cửa sổ dòng lệnh có người nhập.

Lệnh không tự kiểm chứng được người vận hành là ai. Nếu chỉ có một người thật vận hành hệ thống thì việc phê duyệt không còn là kiểm soát độc lập.

### Bước 5. Tạo tổ chức đầu tiên

Sau khi đăng nhập bằng tài khoản quản trị nền tảng:

1. Mở mục **Quản trị nền tảng → Tổ chức**.
2. Tạo tổ chức mới. Tổ chức sẽ được tạo ở trạng thái bản nháp. Nếu tên trùng một tổ chức đã có, hệ thống báo và chỉ tạo khi bạn bấm xác nhận dùng tên trùng.
3. Chọn ít nhất một người dùng đang hoạt động và đã xác minh địa chỉ thư điện tử làm quản trị tổ chức.
4. Chuyển tổ chức sang trạng thái đã duyệt.
5. Quản trị tổ chức có thể vào mục **Thành viên tổ chức** để phân công các vai trò học viên, giảng viên, cố vấn hoặc nhà tuyển dụng.

---

## 6. Cấu hình ứng dụng

Với cách cài đặt nhanh ở Mục 3, công cụ cài đặt đã tự tạo tệp `.env` ở thư mục gốc. Bạn không cần tự tạo tệp cấu hình nếu không muốn thay đổi thiết lập có sẵn.

Nếu cài đặt bằng MySQL có sẵn hoặc cần thay đổi cấu hình, toàn bộ dự án dùng **một tệp mẫu duy nhất** là `.env.example` ở thư mục gốc `LearnLoop/` (dùng chung cho cả Backend và Frontend).

Sao chép `.env.example` thành `.env` ở thư mục gốc rồi điền thông tin phù hợp với máy bạn. **Không đưa tệp `.env` thật lên Git**, vì nó có thể chứa mật khẩu và khóa bí mật.

Một số thiết lập quan trọng:

| Tên thiết lập | Dùng để làm gì? |
|---|---|
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE` | Xác định máy chủ, cổng và cơ sở dữ liệu cần kết nối. |
| `MYSQL_USER`, `MYSQL_PASSWORD` | Tên đăng nhập và mật khẩu của ứng dụng khi kết nối cơ sở dữ liệu. |
| `MYSQL_SSL_CA`, `MYSQL_TLS_SERVER_NAME` | Thông tin chứng chỉ dùng để bảo vệ kết nối đến MySQL. |
| `MYSQL_MIGRATOR_USER`, `MYSQL_MIGRATOR_PASSWORD` | Tài khoản riêng dùng khi cập nhật cấu trúc cơ sở dữ liệu. |
| `JWT_SIGNING_SECRET`, `SUPPORT_SENDER_REF_KEY` | Các khóa bảo mật của ứng dụng; cần tạo giá trị ngẫu nhiên riêng biệt và giữ bí mật. |
| `CORS_ALLOWED_ORIGINS` | Danh sách địa chỉ trang web được phép gửi yêu cầu đến phần xử lý phía máy chủ. |
| `MAIL_TRANSPORT_MODE`, `PUBLIC_APP_URL` | Cấu hình cách gửi thư và địa chỉ ứng dụng được gắn vào thư. |
| `LEARNLOOP_DEMO_SEED_PASSWORD` | Mật khẩu dùng chung cho các tài khoản mẫu khi chủ động nạp dữ liệu mẫu. |
| `AI_PROVIDER_MODE` | Bật, tắt hoặc chọn cách cung cấp chức năng AI. |
| `MARKET_SYNC_ENABLED` | Cho phép hoặc tắt việc đồng bộ dữ liệu thị trường từ nguồn bên ngoài. |

Cả phần xử lý phía máy chủ và giao diện web đều tự đọc tệp `.env` ở thư mục gốc `LearnLoop/`, không phụ thuộc vào thư mục bạn đang đứng khi chạy lệnh. Biến được khai báo trực tiếp trong cửa sổ dòng lệnh hoặc môi trường hệ thống luôn có độ ưu tiên cao hơn tệp `.env`.

Nếu muốn đổi địa chỉ máy chủ mà giao diện web chuyển tiếp `/api` khi phát triển, chỉnh biến `LEARNLOOP_API_PROXY_TARGET` ngay trong tệp `.env` ở thư mục gốc. Không đặt mật khẩu hoặc khóa bí mật vào biến bắt đầu bằng `VITE_`, vì những giá trị đó có thể được đưa vào mã nguồn giao diện.

### Bật gợi ý bằng AI chạy trên máy (Ollama)

Chức năng này giúp Quản trị viên nền tảng phân loại thuật ngữ mới ở trang **Quản trị kỹ năng → Gợi ý thông minh**. Kết quả chỉ là gợi ý, người quản trị phải xem lại trước khi đề xuất. Diễn giải báo cáo thị trường làm theo quy tắc cố định, không dùng mô hình.

1. Cài Ollama từ [ollama.com](https://ollama.com), rồi tải mô hình (khoảng 1 GB):

   ```bash
   ollama pull gemma3:1b-it-qat
   ```

2. Trong tệp `.env`, đặt `AI_PROVIDER_MODE=local_ollama`.
3. Khởi động lại ứng dụng (`Ctrl+C`, rồi `npm run dev`).

**Bộ nhớ cần có:** khi mô hình chưa được nạp, máy cần còn trống ít nhất 1,5 GB RAM; khi mô hình đã nằm trong bộ nhớ thì cần khoảng 0,5 GB. Nếu thiếu, trang báo AI đang bận: đóng bớt thẻ trình duyệt hoặc ứng dụng khác rồi thử lại. Ollama giữ mô hình khoảng 5 phút sau lần dùng cuối; muốn trả lại bộ nhớ ngay, chạy `ollama stop gemma3:1b-it-qat`.

---

## 7. Chạy riêng từng phần của ứng dụng

Thông thường, bạn chỉ cần chạy `npm run dev` tại thư mục gốc. Nếu muốn mở mỗi phần trong một cửa sổ dòng lệnh riêng, hãy làm như sau.

Cửa sổ thứ nhất — phần xử lý phía máy chủ:

```bash
cd backend
npm run dev
```

Cửa sổ thứ hai — giao diện web:

```bash
cd frontend
npm run dev
```

Nếu phần xử lý phía máy chủ không hoạt động, giao diện web sẽ báo lỗi kết nối. Ứng dụng không tự chuyển sang dùng dữ liệu giả.

### Chỉ xem giao diện mẫu

Nếu bạn chỉ muốn xem cách bố trí giao diện mà chưa chuẩn bị cơ sở dữ liệu và phần xử lý phía máy chủ, có thể chạy chế độ xem mẫu:

```bash
cd frontend
npm run dev:mock
```

Chế độ này chỉ phục vụ xem giao diện, không phải cách chạy đầy đủ LearnLoop, không thay thế dữ liệu thật và không được đưa vào bản xây dựng chính thức.

---

## 8. Dữ liệu thị trường

LearnLoop kết nối với 5 nguồn dữ liệu công khai, không yêu cầu khóa truy cập riêng. Hệ thống không tự động quét trang web; thông tin nguồn và liên kết đến bài đăng gốc được giữ lại:

| Nguồn dữ liệu | Nội dung |
|---|---|
| Remotive | Tin tuyển dụng công nghệ thông tin, ưu tiên công việc từ xa. |
| Arbeitnow | Tin tuyển dụng công nghệ thông tin. |
| Jobicy | Tin tuyển dụng công nghệ thông tin từ xa. |
| Ủy ban châu Âu — ESCO | Danh mục nghề nghiệp và kỹ năng. |
| World Bank Open Data | Một số chỉ số thống kê lao động, trong đó có dữ liệu về Việt Nam. |

Các lệnh dưới đây cần được chạy tại thư mục `backend/`.

Kiểm tra tình trạng các nguồn dữ liệu:

```bash
npm run data:status
```

Thử lấy dữ liệu mà chưa ghi vào cơ sở dữ liệu:

```bash
npm run data:sync -- --dry-run --limit=10
```

Thực hiện lấy dữ liệu và ghi kết quả vào cơ sở dữ liệu:

```bash
npm run data:sync -- --apply --limit=25
```

Lệnh thử nghiệm không ghi dữ liệu. Chỉ dùng lệnh có `--apply` sau khi đã kiểm tra nguồn dữ liệu và chắc chắn muốn lưu kết quả. Việc đồng bộ cần có tài khoản quản trị nền tảng đang hoạt động và thiết lập `MARKET_SYNC_ENABLED=true`. Nếu không ghi `--limit`, lệnh dùng số tin tối đa trong biến `MARKET_SYNC_MAX_RECORDS_PER_SOURCE`. Nguồn Remotive chỉ cho gọi 4 lần trong 24 giờ; khi đủ lượt, lệnh bỏ qua nguồn này, báo thời điểm chạy lại và kết thúc với mã lỗi nếu không còn nguồn nào khác để lấy.

**Lần đầu đồng bộ, tin chưa được lưu ngay.** Mỗi nguồn mới phải được hai quản trị nền tảng khác nhau kiểm tra trước khi sử dụng:

1. Chạy lệnh có `--apply` một lần. LearnLoop ghi nhận các nguồn ở trạng thái **Ứng viên** và cho biết nguồn nào đang chờ kiểm tra.
2. Đăng nhập bằng tài khoản quản trị nền tảng, ví dụ `platform-admin@example.test`. Mở **Nguồn dữ liệu IT**, chọn từng nguồn và chấm đủ 9 tiêu chí.
3. Đăng xuất, đăng nhập bằng quản trị thứ hai, ví dụ `platform-admin-2@example.test`. Mở lại nguồn đó và bấm kích hoạt.
4. Chạy lại lệnh có `--apply`. Lần này tin tuyển dụng và báo cáo được lưu; xem ở trang **Việc làm IT** với chế độ dữ liệu **Thực tế**.

Trong ứng dụng, mọi thay đổi danh mục kỹ năng và vai trò do một quản trị viên nền tảng đề xuất và **một người khác** phê duyệt, nên cần ít nhất hai quản trị viên. Lệnh nhập danh mục bên dưới dành cho người vận hành máy chủ và không qua bước duyệt.

Nếu cơ sở dữ liệu chưa có danh mục kỹ năng, có thể cần nhập danh mục trước khi đồng bộ:

```bash
npm run skills:import -- --apply
```

---

## 9. Kiểm tra và tạo bản đóng gói

Các lệnh dưới đây dành cho người kiểm tra hoặc phát triển dự án. Chạy tại thư mục gốc `LearnLoop/`.

Chạy các bài kiểm tra tự động của phần xử lý phía máy chủ và giao diện web:

```bash
npm test
```

Tạo bản giao diện đã đóng gói để chuẩn bị triển khai:

```bash
npm run build
```

Để chạy kiểm tra có kết nối MySQL, cần tạo cơ sở dữ liệu kiểm thử trước. Các lệnh dưới đây có thể tạo hoặc thay đổi cơ sở dữ liệu kiểm thử `learnloop_test`; chỉ chạy trên môi trường kiểm thử riêng:

```bash
npm run db:test-setup
npm run test:mysql
```

`db:test-setup` chỉ tạo mới. Khi mã có thêm phiên bản cơ sở dữ liệu, hãy xóa cơ sở dữ liệu `learnloop_test` và tệp `.env.test` rồi chạy lại lệnh này.

Muốn xem thử bản giao diện đã đóng gói trên máy cá nhân, chuyển vào thư mục `frontend/` và chạy:

```bash
npm run preview
```

---

## 10. Quản lý cơ sở dữ liệu và dừng ứng dụng

- **Cập nhật khi lấy mã nguồn mới:** tại thư mục gốc, chạy `npm install` rồi `npm run migrate`. Lệnh `migrate` chỉ thêm phần cấu trúc còn thiếu vào cơ sở dữ liệu riêng và giữ nguyên dữ liệu. Nên sao lưu trước bằng `npm run db:backup`.
- **Dừng LearnLoop:** nhấn `Ctrl + C` trong cửa sổ dòng lệnh đang chạy `npm run dev`.
- **Kiểm tra tình trạng cơ sở dữ liệu riêng:** tại thư mục gốc, chạy:

  ```bash
  npm run db:status
  ```

- **Dừng cơ sở dữ liệu riêng:**

  ```bash
  npm run db:stop
  ```

- **Khởi động lại cơ sở dữ liệu riêng:**

  ```bash
  npm run db:start
  ```

Các lệnh quản lý trên áp dụng cho máy chủ MySQL riêng được tạo bằng `npm run setup:local`. Không dùng chúng để điều khiển một máy chủ MySQL khác trên máy.

### Sao lưu và khôi phục dữ liệu

Tạo bản sao lưu dữ liệu của môi trường riêng:

```bash
npm run db:backup
```

Tệp sao lưu được lưu trong thư mục sao lưu của môi trường MySQL riêng, nằm ngoài kho mã nguồn. Hãy giữ tệp này an toàn vì nó có thể chứa dữ liệu người dùng.

**Cảnh báo:** Khôi phục dữ liệu sẽ thay thế toàn bộ dữ liệu hiện có trong cơ sở dữ liệu `learnloop_dev`. Chỉ thực hiện khi bạn chắc chắn chọn đúng tệp sao lưu và chấp nhận mất dữ liệu hiện tại. Nên dừng ứng dụng trước khi khôi phục.

```bash
npm run db:restore -- --file <duong-dan-tep-sao-luu.sql> --confirm-database learnloop_dev
```

Thay `<duong-dan-tep-sao-luu.sql>` bằng đường dẫn thực tế đến tệp sao lưu.

---

## 11. Xử lý một số vấn đề thường gặp

| Vấn đề | Cách kiểm tra và xử lý |
|---|---|
| Không chạy được lệnh của Node.js | Kiểm tra `node -v`. LearnLoop yêu cầu Node.js phiên bản 24 trở lên. |
| Cài đặt thư viện thất bại | Kiểm tra kết nối Internet và thử chạy lại `npm install` tại thư mục gốc. Không sao chép `node_modules` từ máy khác. |
| Ứng dụng báo thiếu cấu hình | Kiểm tra đã tạo `.env` ở thư mục gốc chưa. Nếu cài đặt thủ công, sao chép từ `.env.example` rồi điền đầy đủ các giá trị cần thiết. |
| Cổng của ứng dụng đang được sử dụng | Đóng ứng dụng đang chiếm cổng hoặc đổi cổng trong cấu hình tương ứng. Nếu đổi cổng phần xử lý phía máy chủ, cần cập nhật cả địa chỉ kết nối của giao diện web. |
| Không tạo được cơ sở dữ liệu riêng | Kiểm tra MySQL, OpenSSL và cổng đã chọn. Nếu cổng mặc định đang bận, chọn một cổng khác đã xác nhận còn trống. Không chọn cổng đang được ứng dụng khác sử dụng. |
| Không kết nối được MySQL | Kiểm tra máy chủ MySQL đang chạy, tên cơ sở dữ liệu, tài khoản, mật khẩu và đường dẫn chứng chỉ bảo mật trong `.env` ở thư mục gốc. |
| Ứng dụng không khởi chạy sau khi bật gửi thư điện tử | Kiểm tra cơ sở dữ liệu đã sẵn sàng và các bảng cần thiết đã được tạo. Nếu dùng Mailpit, cần khởi chạy Mailpit riêng. |
| Giao diện không kết nối được với máy chủ | Đảm bảo cả hai phần của ứng dụng đang chạy và địa chỉ kết nối trong cấu hình giao diện trỏ đúng đến máy chủ. |
| Trình duyệt báo không được phép kết nối | Kiểm tra địa chỉ trang web đang mở đã có trong `CORS_ALLOWED_ORIGINS` hay chưa. Địa chỉ phải khớp chính xác với địa chỉ được cấu hình. |
| Không nhận được thư điện tử đăng ký hoặc khôi phục mật khẩu | Tài khoản mẫu có thể đăng nhập ngay, không cần thư điện tử. Nếu thử đăng ký mới, hãy bật Mailpit và kiểm tra hộp thư tại `http://127.0.0.1:8025`. |
| Không tạo được tài khoản quản trị ban đầu | Cơ sở dữ liệu có thể đã từng có tài khoản quản trị nền tảng. Nếu đã dùng bản cài có dữ liệu mẫu, hãy đăng nhập bằng `platform-admin@example.test` thay vì tạo thêm tài khoản ban đầu. |
| Không thể cập nhật cấu trúc cơ sở dữ liệu | Kiểm tra đã dùng đúng tài khoản dành cho việc cập nhật cấu trúc, đã cấp quyền theo hướng dẫn và đang kết nối đúng cơ sở dữ liệu hay chưa. |
| Chức năng AI không phản hồi | Kiểm tra Ollama đã cài, đang chạy, đã tải mô hình, tệp `.env` có `AI_PROVIDER_MODE=local_ollama` và máy còn đủ RAM trống (xem Mục 6). Không bật AI thì các chức năng khác vẫn dùng bình thường. |

---

## 12. Công nghệ sử dụng

| Phần | Công nghệ chính |
|---|---|
| Giao diện web | React, Vite, React Router, Axios, Tailwind CSS |
| Xử lý phía máy chủ | Node.js, Express, `zod` để kiểm tra dữ liệu gửi lên |
| Cơ sở dữ liệu | MySQL 8.0, viết câu lệnh SQL trực tiếp qua `mysql2`, không dùng ORM |

Một số thư viện được thêm và lý do:

| Thư viện | Dùng để làm gì? |
|---|---|
| `argon2` | Mã hóa mật khẩu bằng thuật toán Argon2id, khó dò hơn các cách cũ. |
| `jose` | Tạo và kiểm tra mã đăng nhập (JWT). |
| `helmet`, `express-rate-limit` | Thêm tiêu đề bảo mật và giới hạn số lần gọi để chống dò mật khẩu. |
| `@fastify/busboy`, `csv-parse` | Nhận và đọc tệp CSV khi nhập tin tuyển dụng. |

So với khung mẫu của môn học, dự án có vài điểm khác:

- Thư mục phía máy chủ tên là `backend/`, các tệp cập nhật cơ sở dữ liệu nằm ở `db/migrations/`.
- Chia theo từng phân hệ trong `backend/src/modules/`. Cả 8 phân hệ nghiệp vụ đều tuân thủ đầy đủ 5 lớp (`routes`, `controller`, `schemas`, `service`, `repository`), không đặt SQL trong `service`. Riêng `ai-governance-gateway` là cổng hạ tầng gọi AI nên không có lớp HTTP riêng.
- Địa chỉ API bắt đầu bằng `/api/v1`.
- Mã đăng nhập ngắn hạn được giữ trong bộ nhớ trình duyệt, mã làm mới nằm trong cookie `HttpOnly`.

---

## 13. Triển khai và tài liệu tham khảo

### Lệnh khởi chạy ở môi trường chính thức

Các lệnh dưới đây chỉ là bước khởi chạy ứng dụng sau khi máy chủ, cơ sở dữ liệu, chứng chỉ và biến môi trường đã được chuẩn bị đầy đủ. Lệnh khởi chạy không tự cập nhật cấu trúc cơ sở dữ liệu hoặc nạp dữ liệu mẫu. Không sử dụng cấu hình hoặc mật khẩu của môi trường trải nghiệm cho môi trường chính thức.

Phần xử lý phía máy chủ, thực hiện tại `backend/`:

```bash
npm ci --omit=dev
npm run start:prod
```

Tạo bản giao diện web, thực hiện tại `frontend/`:

```bash
npm ci
npm run build
```

Trước khi đưa lên máy chủ thật, tối thiểu cần: chạy qua HTTPS, đặt `COOKIE_SECURE=true`, khai báo đúng địa chỉ trang web trong `CORS_ALLOWED_ORIGINS`, dùng khóa và mật khẩu riêng. Phiên bản V1 hiện mới được kiểm chứng trên máy cá nhân; máy chủ chủ động từ chối khởi động ở `APP_ENV=production` cho đến khi hoàn tất bộ giới hạn tốc độ phân tán.

Giao diện và API phải được phục vụ trên cùng một địa chỉ web: máy chủ web trả các tệp trong `frontend/dist` và chuyển tiếp đường dẫn `/api` đến backend, giống cách `npm run dev` đang làm. `CORS_ALLOWED_ORIGINS` chỉ dùng để kiểm tra nguồn gửi yêu cầu; đặt giao diện và API ở hai địa chỉ khác nhau chưa được hỗ trợ.

### Tài liệu đi kèm dự án

- [Tài liệu API (các điểm kết nối dữ liệu)](docs/api.md)
- [Sơ đồ cơ sở dữ liệu](docs/erd.png)
- [Danh sách tài khoản mẫu và kịch bản trình diễn](docs/testing/demo-accounts-matrix.md)

---

**Chúc bạn có trải nghiệm tốt với LearnLoop!**
