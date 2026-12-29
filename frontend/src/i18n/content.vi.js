import { getLocale } from './locale.js';

// The self-check questions come from the server in English; the Vietnamese screen shows these translations.
// A sentence without a translation is shown as the server sent it.
const VI = {
  'Node.js Backend Fundamentals': 'Nền tảng Backend với Node.js',
  'Relational SQL & Data Integrity': 'SQL quan hệ và tính toàn vẹn dữ liệu',
  'Cloud & Security Operations Basics': 'Cơ bản về vận hành đám mây và bảo mật',

  'Why should an Express route use parameterized SQL queries instead of string concatenation?': 'Vì sao một route Express nên dùng truy vấn SQL có tham số thay vì nối chuỗi?',
  'To prevent SQL injection by separating query structure from user input': 'Để chống SQL injection bằng cách tách cấu trúc câu truy vấn khỏi dữ liệu người dùng nhập',
  'To bypass database transactions automatically': 'Để tự động bỏ qua giao dịch của cơ sở dữ liệu',
  'To disable foreign key constraints during reads': 'Để tắt ràng buộc khóa ngoại khi đọc dữ liệu',
  'To store passwords without hashing': 'Để lưu mật khẩu mà không cần băm',
  'Review prepared statements and SQL injection prevention in Node.js database gateways.': 'Ôn lại câu lệnh chuẩn bị sẵn (prepared statement) và cách chống SQL injection ở lớp truy cập dữ liệu Node.js.',

  'What is the safest behavior when a database transaction fails while writing an audit log?': 'Khi ghi nhật ký kiểm toán bị lỗi giữa một giao dịch, cách xử lý nào an toàn nhất?',
  'Ignore the audit error and commit the domain update anyway': 'Bỏ qua lỗi nhật ký và vẫn lưu thay đổi nghiệp vụ',
  'Roll back the entire transaction so domain state and audit stay consistent': 'Hoàn tác toàn bộ giao dịch để dữ liệu nghiệp vụ và nhật ký luôn khớp nhau',
  'Retry the write without checking authorization again': 'Ghi lại lần nữa mà không kiểm tra quyền',
  'Return HTTP 200 with the raw SQL error message': 'Trả về HTTP 200 kèm nguyên văn thông báo lỗi SQL',
  'Review atomic transaction boundaries and fail-closed audit logging patterns.': 'Ôn lại phạm vi giao dịch nguyên tử và nguyên tắc "không ghi được nhật ký thì không thực hiện".',

  'Where should a browser-based SPA store a short-lived Access JWT under the LearnLoop security model?': 'Theo cách bảo mật của LearnLoop, ứng dụng web một trang (SPA) nên giữ Access JWT ngắn hạn ở đâu?',
  'In URL query parameters for easy bookmarking': 'Trong tham số trên URL để tiện đánh dấu trang',
  'In localStorage permanently across browser restarts': 'Trong localStorage, giữ lâu dài kể cả khi mở lại trình duyệt',
  'In application memory (RAM), paired with an httpOnly refresh cookie': 'Trong bộ nhớ của ứng dụng (RAM), đi cùng cookie làm mới dạng httpOnly',
  'In a public JavaScript configuration file': 'Trong một tệp cấu hình JavaScript công khai',
  'Review token storage trade-offs, XSS exposure, and httpOnly cookie refresh flows.': 'Ôn lại ưu nhược của các nơi lưu token, rủi ro XSS và cách làm mới phiên bằng cookie httpOnly.',

  'Which MySQL column type best represents a calendar target date that must not shift across timezones?': 'Kiểu cột MySQL nào phù hợp nhất để lưu một ngày mục tiêu trên lịch, không được lệch khi đổi múi giờ?',
  'VARCHAR(255) storing locale strings': 'VARCHAR(255) lưu chuỗi ngày theo từng ngôn ngữ',
  'FLOAT storing epoch days': 'FLOAT lưu số ngày tính từ mốc epoch',
  'JSON storing browser timezone offsets': 'JSON lưu độ lệch múi giờ của trình duyệt',
  'Review the distinction between calendar DATE values and UTC DATETIME(3) timestamps.': 'Ôn lại sự khác nhau giữa giá trị ngày (DATE) và thời điểm theo UTC (DATETIME(3)).',

  'What does a composite UNIQUE index on (owner_user_id, idempotency_key) primarily protect against?': 'Chỉ mục UNIQUE ghép trên (owner_user_id, idempotency_key) chủ yếu ngăn điều gì?',
  'Duplicate writes caused by retried submissions from the same user': 'Ghi trùng do cùng một người dùng gửi lại yêu cầu',
  'Missing TLS certificates on the database socket': 'Thiếu chứng chỉ TLS trên kết nối cơ sở dữ liệu',
  'Excessive password lengths': 'Mật khẩu quá dài',
  'Cross-origin cookie leakage': 'Cookie bị lộ sang nguồn khác',
  'Review idempotency keys and database-enforced uniqueness under concurrent retries.': 'Ôn lại khóa chống gửi trùng và ràng buộc duy nhất do cơ sở dữ liệu bảo đảm khi nhiều yêu cầu đến cùng lúc.',

  'Why is ON DELETE RESTRICT commonly chosen for historical review and audit tables?': 'Vì sao các bảng lịch sử duyệt và kiểm toán thường dùng ON DELETE RESTRICT?',
  'To speed up full-table scans': 'Để quét toàn bảng nhanh hơn',
  'To prevent silent cascading deletion of audit or verification history': 'Để lịch sử kiểm toán hoặc xác minh không bị xóa dây chuyền mà không ai hay',
  'To allow NULL foreign keys in non-nullable columns': 'Để khóa ngoại nhận NULL ở cột không cho phép NULL',
  'To automatically convert rows to JSON archives': 'Để tự chuyển các dòng thành bản lưu JSON',
  'Review referential integrity choices: RESTRICT vs CASCADE vs SET NULL.': 'Ôn lại các lựa chọn toàn vẹn tham chiếu: RESTRICT, CASCADE và SET NULL.',

  'What does the principle of least privilege require for an application database account?': 'Nguyên tắc quyền tối thiểu yêu cầu gì với tài khoản cơ sở dữ liệu của ứng dụng?',
  'Granting SUPER and DROP rights for convenience': 'Cấp luôn quyền SUPER và DROP cho tiện',
  'Granting only the runtime DML privileges the application actually needs': 'Chỉ cấp đúng những quyền đọc ghi dữ liệu mà ứng dụng cần khi chạy',
  'Sharing the root credential between migrations and runtime traffic': 'Dùng chung tài khoản root cho cả nâng cấp cấu trúc lẫn chạy ứng dụng',
  'Disabling TLS verification on loopback connections': 'Tắt kiểm tra TLS khi kết nối trên cùng máy',
  'Review separation between migration identities and runtime application database accounts.': 'Ôn lại việc tách tài khoản nâng cấp cấu trúc khỏi tài khoản chạy ứng dụng.',

  'Why should structured logs redact secrets, tokens, and private journal content?': 'Vì sao nhật ký hệ thống phải che mật khẩu, token và nội dung nhật ký riêng tư?',
  'To prevent credential compromise and privacy leaks through log sinks': 'Để tránh lộ thông tin đăng nhập và dữ liệu riêng tư qua nơi lưu log',
  'To make HTTP status codes return 201 instead of 200': 'Để mã trạng thái HTTP trả về 201 thay vì 200',
  'To avoid needing Zod request validation': 'Để khỏi phải kiểm tra dữ liệu đầu vào bằng Zod',
  'To disable CORS origin checks': 'Để tắt kiểm tra nguồn CORS',
  'Review log redaction allowlists and sensitive-data minimization controls.': 'Ôn lại danh sách trường được phép ghi log và cách giảm tối đa dữ liệu nhạy cảm.',

  'What makes a /healthz endpoint safe for monitoring without leaking internals?': 'Điều gì giúp đường dẫn kiểm tra sức khỏe /healthz an toàn để giám sát mà không lộ chi tiết bên trong?',
  'Returning environment variables and stack traces': 'Trả về biến môi trường và chi tiết lỗi của máy chủ',
  'Returning a minimal status payload without secrets, versions, or SQL details': 'Chỉ trả trạng thái tối thiểu, không kèm bí mật, phiên bản hay chi tiết SQL',
  'Executing schema migrations on every health check': 'Chạy nâng cấp cấu trúc dữ liệu mỗi lần kiểm tra',
  'Listing all active user emails': 'Liệt kê email của mọi người dùng đang hoạt động',
  'Review safe operational health endpoints and error envelope sanitization.': 'Ôn lại cách làm đường kiểm tra sức khỏe an toàn và làm sạch nội dung lỗi trả ra.',
};

export function localizeQuiz(value, locale = getLocale()) {
  if (locale !== 'vi') return value;
  if (typeof value === 'string') return Object.hasOwn(VI, value) ? VI[value] : value;
  if (Array.isArray(value)) return value.map((item) => localizeQuiz(item, locale));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localizeQuiz(item, locale)]));
  return value;
}
