# LearnLoop V1 — Tài liệu API (`docs/api.md`)

Tài liệu tóm tắt toàn bộ REST API đang chạy của backend LearnLoop. Mọi đường dẫn bắt đầu bằng `/api/v1`.

- **Base URL (Local Live Backend):** `http://127.0.0.1:3000/api/v1` (qua Vite proxy: `http://127.0.0.1:5173/api/v1`)
- **Định dạng dữ liệu:** JSON (`application/json`), giới hạn cố định **`262,144` bytes (`256 KB`)**. Upload CSV multipart tối đa **`5 MB`** / **`5,000` dòng dữ liệu**.
- **Thời gian:** UTC ISO-8601 (`YYYY-MM-DDTHH:mm:ss.sssZ`). Session MySQL luôn đặt `+00:00`.

---

## 1. Xác thực (Authentication), Phân quyền (Authorization) & CSRF

- **Access Token:** JWT ký HS256 bằng thư viện `jose` (`15` phút, lưu **in-memory** phía Frontend, gửi qua header `Authorization: Bearer <token>`).
- **Refresh Token:** Cookie **`HttpOnly; SameSite=Lax`** (`7` ngày idle / `30` ngày absolute), xoay vòng (`rotation`) có phát hiện tái sử dụng (`reuse detection`).
- **CSRF Guard:** Mọi mutation dùng cookie (`login`, `refresh`, `logout`, `logout-all`) kiểm tra chặt `Origin`/`Referer` theo `CORS_ALLOWED_ORIGINS` **và** header tĩnh chống simple-form **`X-CSRF-Protection: 1`** (`403 CSRF_HEADER_MISSING`).
- **Thứ tự Middleware trên route:** `requestId` → security headers (`helmet`) → rate limit *(trước khi đọc body)* → `authenticate` *(JWT và trạng thái sống trong DB)* → `requireRole` *(chỉ route theo vai trò nền tảng)* → parse JSON → `validate` hoặc schema `zod` → handler → service *(quyền theo tổ chức/nhóm và quyền sở hữu, trong cùng transaction qua `authz-tx.js`)* → `errorHandler` / `notFound` tập trung.
- **Kiểm dữ liệu vào:** `http/middleware/validate.js` (cộng đồng, giáo dục, pulse, case hỗ trợ, onboarding) kiểm hình dạng, kiểu và trường được nhận, trả `422 VALIDATION_ERROR` kèm `details`; độ dài, trạng thái và quy tắc nghiệp vụ do service kiểm. Các nhóm route khác dùng schema `zod` trong module. Vì `validate` chạy trước service, một request vừa sai dữ liệu vừa thiếu quyền tổ chức sẽ nhận `422` trước.
- **Step-Up Password:** Các hành động nhạy cảm (đóng tài khoản, thay đổi trạng thái org/user, exceptional access / audience narrowing) yêu cầu xác nhận mật khẩu Argon2id ngay trong transaction.
- **Password Policy V1:** tối thiểu `15` Unicode code points, không trim/truncate, kiểm tra NFC + blocklist mật khẩu yếu; hash Argon2id (`19 MiB`, `t=2`, `p=1`).
- **Vai trò chuẩn (Canonical Roles):**
  - **Platform:** `platform_admin`, `platform_moderator` (đăng ký không tạo vai trò nào; dòng quyền `learner` cũ bị bỏ qua)
  - **Organization:** `org_admin`, `instructor`, `mentor`, `employer`, `learner` (quyền cụ thể ghi ở cột phân quyền của từng endpoint)
  - **Community:** `group_owner`, `group_moderator`, `member`
- **Organization Suspension:** mọi request phạm vi org bị `suspended` trả về **`403 ORG_SUSPENDED`**; Personal Workspace vẫn hoạt động.
- **Privacy Suppression (`N >= 10`):** báo cáo giáo dục Education chỉ trả metric khi có tối thiểu `10` distinct contributors; áp dụng primary + complementary suppression, chặn custom `dateFrom`/`dateTo` và chặn gộp cohort khác `similarity_pool_key`.

---

## 2. Format Response & Mã lỗi Chuẩn

**Success Envelope:**
```json
{
  "data": {},
  "pagination": { "limit": 20, "offset": 0, "total": 0 },
  "meta": { "requestId": "<uuid>", "timestampUtc": "2026-12-22T09:00:00.000Z" }
}
```
*(Trường `pagination` chỉ có ở các endpoint phân trang; một số endpoint dùng cursor `nextCursor`/`hasNext`.)*

**Error Envelope:**
```json
{
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Invalid email or password",
    "details": [],
    "requestId": "<uuid>"
  }
}
```

| HTTP | Mã lỗi tiêu biểu | Ý nghĩa |
|---:|---|---|
| `400` | `INVALID_JSON`, `BAD_REQUEST` | JSON lỗi cú pháp hoặc thiếu header bắt buộc |
| `401` | `UNAUTHORIZED`, `INVALID_CREDENTIALS`, `STEP_UP_REQUIRED` | Chưa xác thực, sai thông tin đăng nhập, hoặc sai mật khẩu step-up |
| `403` | `FORBIDDEN`, `ORG_SUSPENDED`, `APPROVAL_REF_CONTEXT_MISMATCH` | Không đủ quyền, org đang bị đình chỉ, hoặc `approvalRef` sai ngữ cảnh |
| `404` | `RESOURCE_NOT_FOUND` | Không tìm thấy tài nguyên (hoặc chống enumeration ngoài phạm vi) |
| `409` | `DUPLICATE_RESOURCE`, `IDEMPOTENCY_CONFLICT`, `APPROVAL_REF_ALREADY_USED`, `INVALID_STATE_TRANSITION` | Trùng dữ liệu, xung đột idempotency key/payload, tái dùng token single-use |
| `422` | `VALIDATION_ERROR`, `WEAK_OR_BLOCKED_PASSWORD`, `CUSTOM_DATE_RANGE_FORBIDDEN`, `COHORT_MERGE_FORBIDDEN`, `SUPPRESSED_COHORT_CANNOT_LINK`, `APPROVAL_REF_INVALID_OR_EXPIRED` | Sai cấu trúc dữ liệu, mật khẩu yếu, hoặc vi phạm ràng buộc nghiệp vụ/privacy |
| `429` | `RATE_LIMIT_EXCEEDED` | Vượt ngưỡng rate limit (`Retry-After` header) |
| `500` | `INTERNAL_ERROR` | Lỗi nội bộ (không rò rỉ stack trace / SQL / secrets) |
| `503` | `SERVICE_UNAVAILABLE`, `DB_LOCK_TIMEOUT`, `TRANSIENT_DB_DEADLOCK`, `APPROVAL_STORE_NOT_CONFIGURED` | Mất hoặc bị từ chối kết nối database, timeout khóa `1205` (không auto-retry), deadlock đã hết lượt thử, hoặc dịch vụ phụ trợ chưa cấu hình |

**Rate Limit chính (in-memory V1, `TRUST_PROXY=false`):**
- Auth: giới hạn riêng theo IP/email cho login, register, verify, password reset.
- Direct Assignment: bảo vệ riêng các mutation gán thành viên org.
- Education Analytics: `120/15m` IP, `60/15m` user chỉ trên `GET .../education/reports` và `GET .../education/topics`.
- Personal Growth: `300/15m` IP, `120/15m` user (bao gồm cả evidence review).
- Check-in (`POST .../pulses`): `10/15m` mỗi người dùng.

**Gửi lặp:** các lệnh tạo nhật ký, mục tiêu, roadmap và mục roadmap, minh chứng, check-in, phản hồi, nhóm, bài viết, bình luận, đề xuất cải tiến và You Said–We Did: cùng người gửi y hệt nội dung trong 5 giây thì nhận lại phản hồi đầu tiên, không tạo bản ghi thứ hai (bộ nhớ một tiến trình).

**Đăng ký:** `POST /auth/register` trả cùng một phản hồi `201` cho email mới và email đã có tài khoản. Đăng ký lại bằng email đang chờ xác minh thì mật khẩu cũ bị bỏ và chủ email nhận thư **đặt mật khẩu**: chỉ người mở được hộp thư mới đặt được mật khẩu và kích hoạt tài khoản. Tài khoản đã hoạt động chỉ nhận thư đặt lại mật khẩu, mật khẩu hiện tại không đổi. Tài khoản bị khóa hoặc đã đóng không nhận gì.

---

## 3. Danh mục Endpoints Theo Domain

### 3.1. Health & Readiness
| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/api/v1/healthz` | Public | Liveness check (`{ "status": "ok" }`, không truy vấn DB) |
| `GET` | `/api/v1/readyz` | Public | Readiness check (`200 ready` / `503 shutting_down` / `503 database_unavailable`) |

### 3.2. Identity, Session, Contexts & Account Owner
| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Đăng ký tài khoản (`Password Policy V1`); `data.verificationEmail` luôn là `queued` (thư gửi sau; lỗi gửi chỉ nằm trong log của máy chủ) |
| `POST` | `/api/v1/auth/verify-email` | Public | Xác minh email qua token hash |
| `POST` | `/api/v1/auth/verify-email/resend` | Public | Gửi lại email xác minh |
| `POST` | `/api/v1/auth/login` | Public + Origin Guard | Đăng nhập, trả JWT + HttpOnly refresh cookie |
| `POST` | `/api/v1/auth/refresh` | Refresh Cookie | Xoay vòng refresh token, cấp JWT mới |
| `POST` | `/api/v1/auth/logout` | Refresh Cookie | Đăng xuất phiên hiện tại |
| `POST` | `/api/v1/auth/logout-all` | Bearer + Cookie | Thu hồi toàn bộ phiên đăng nhập của user |
| `POST` | `/api/v1/auth/password-reset/request` | Public | Yêu cầu đặt lại mật khẩu |
| `POST` | `/api/v1/auth/password-reset/confirm` | Public | Xác nhận token + mật khẩu mới |
| `GET` | `/api/v1/me/contexts` | Bearer | Danh sách workspace (Personal + approved org contexts); mỗi tổ chức kèm `newRoles` là các vai trò được gán trong 30 ngày qua mà người dùng chưa xem |
| `POST` | `/api/v1/me/contexts/roles-seen` | Bearer | Đánh dấu đã xem vai trò mới, body `{ "seenUntil": "<ISO 8601>" }` |
| `POST` | `/api/v1/users/me/delete-request` | Bearer + Step-Up | Chủ tài khoản tự đóng tài khoản (dữ liệu cá nhân được thay bằng định danh giả, dữ liệu cộng đồng được xử lý kèm theo) |

### 3.3. Platform Admin, Org Admin & Scoped Audit Viewer
| Method | Path | Role | Mô tả |
|---|---|---|---|
| `GET` | `/api/v1/admin/orgs` | `platform_admin` | Danh sách organization (phân trang, tìm kiếm, lọc status) |
| `POST` | `/api/v1/admin/orgs` | `platform_admin` | Tạo draft organization |
| `PATCH` | `/api/v1/admin/orgs/:orgId/status` | `platform_admin` | Đổi trạng thái (`approved`, `suspended`, ...) |
| `POST` | `/api/v1/admin/orgs/:orgId/org-admins` | `platform_admin` | Gán Org Admin (không tự gán mình); người đang giữ vai trò khác trả `409 ROLE_REPLACEMENT_REQUIRED`, gửi lại với `replaceRoles: true` và `reason` |
| `GET` | `/api/v1/admin/orgs/:orgId/org-admins` | `platform_admin` | Org Admin hiện tại của tổ chức |
| `POST` | `/api/v1/admin/orgs/:orgId/org-admins/revoke` | `platform_admin` + Step-Up | Gỡ quyền Org Admin (`userId`, `reason`, `stepUpPassword`); người cuối cùng của tổ chức đã duyệt trả `409 LAST_ORG_ADMIN_PROTECTED` |
| `GET` | `/api/v1/admin/users` | `platform_admin` | Danh sách users |
| `PATCH` | `/api/v1/admin/users/:userId/platform-roles` | `platform_admin` | Chỉ **thu hồi** `platform_moderator` trực tiếp; `grant` luôn trả `409 APPROVAL_REQUIRED` |
| `GET` | `/api/v1/admin/governance` | `platform_admin` | Số Admin/Moderator; số báo cáo chuyển cấp (tổng, nghiêm trọng, chưa nhận, quá hạn); đề nghị đang mở kèm các phê duyệt; sự cố chờ hậu kiểm |
| `POST` | `/api/v1/admin/platform-role-requests` | `platform_admin` + Step-Up | Đề nghị `grant`, `revoke`, `suspend` hoặc `resign` (`userId`, `roleCode`, `action`, `reason`, `evidenceRef`, `stepUpPassword`); cấp Moderator khi dưới hai Admin trả `409 QUORUM_UNAVAILABLE` |
| `POST` | `/api/v1/admin/platform-role-requests/:id/decision` | `platform_admin` khác + Step-Up | `approve`, `reject`, `recuse`, hoặc `cancel` (chỉ người đề nghị). Cấp quyền cần **hai** phê duyệt; quyết định lần hai của cùng người trả `409 ALREADY_DECIDED` |
| `POST` | `/api/v1/admin/security-incidents/:id/review` | `platform_admin` khác + Step-Up | Hậu kiểm sự cố khóa tài khoản Platform Admin (`note`) |
| `PATCH` | `/api/v1/admin/users/:userId/status` | `platform_admin` + Step-Up | Suspend/activate/close tài khoản (bảo vệ Last Active Admin). Khóa tài khoản Platform Admin cần `incidentRef` (`409 SECURITY_INCIDENT_REQUIRED`); đóng phải thu hồi quyền trước (`409 PLATFORM_ROLE_MUST_BE_REVOKED`) |
| `GET` | `/api/v1/admin/users/:userId/closure-successors` | `platform_admin` | Các nhóm mà tài khoản là chủ duy nhất và thành viên có thể tiếp quản (`q` tìm theo tên); dùng để chọn `communityOwnerSuccessors` trước khi đóng tài khoản |
| `GET` | `/api/v1/orgs/:orgId/members` | `org_admin` | Danh sách thành viên org |
| `POST` | `/api/v1/orgs/:orgId/members` | `org_admin` (có giới hạn tần suất riêng) | Direct assignment thành viên vào org |
| `PATCH` | `/api/v1/orgs/:orgId/members/:membershipId/roles` | `org_admin` | Cập nhật vai trò thành viên |
| `DELETE` | `/api/v1/orgs/:orgId/members/:membershipId` | `org_admin` | Thu hồi membership; không dùng được với Org Admin (`403`) |
| `POST` | `/api/v1/orgs/:orgId/members/me/leave` | Thành viên | Tự rời tổ chức (`reason`); Org Admin cuối cùng nhận `409` |
| `POST` | `/api/v1/orgs/:orgId/members/:membershipId/shares` | `org_admin` | Chia sẻ một mục cho Employer (`shareCode`: `ORG_COMPARABLE_COHORT_PULSE` hoặc `ORG_PUBLISHED_OUTCOMES`, `reason`) |
| `POST` | `/api/v1/orgs/:orgId/members/:membershipId/shares/revoke` | `org_admin` | Ngừng chia sẻ; yêu cầu kế tiếp của Employer nhận `403 REPORT_NOT_SHARED` |
| `GET` | `/api/v1/orgs/:orgId/audit-logs` | `org_admin` | Audit Viewer phạm vi org (`ORG_ACTION_CODES`, 10 mã — gồm `SUPPORT_CASE_REASSIGNED`, không lộ metadata/reason/PII) |
| `GET` | `/api/v1/platform-admin/audit-logs` | `platform_admin` | Audit Viewer phạm vi platform (`PLATFORM_ACTION_CODES`, 56 mã — không lộ metadata/reason/PII) |

> **Lưu ý hành vi Audit Viewer:** Hai endpoint có allowlist tách biệt hoàn toàn giữa Platform và Organization; backend là nguồn quyết định cuối cùng (dropdown UI đồng bộ 1:1 với allowlist tương ứng). `PLATFORM_ACTION_CODES` bao gồm các sự kiện quản trị org, bảo mật xác thực (`AUTH_*`), quản trị nền tảng (trên giao diện và bằng công cụ dòng lệnh), vòng đời tài khoản, truy cập đặc biệt hỗ trợ (chỉ metadata), quản trị nguồn/import Market và quản trị Taxonomy. Các sự kiện nghiệp vụ `COMMUNITY_*`, `EDU_*`, `GROWTH_*` và `SUPPORT_*` của người gửi/xử lý case vẫn bị từ chối mặc định (không hiển thị trên Audit Viewer).

### 3.4. Market Intelligence & AI Governance
| Method | Path | Auth / Role | Mô tả |
|---|---|---|---|
| `GET` | `/api/v1/market/jobs` | Public | Tìm kiếm việc làm đã duyệt (`q`, `roleId`, `skillId`, `itDomain`, `careerLevel`, `geography`, `datasetType=real\|synthetic\|all` mặc định `real`, `freshness`) |
| `GET` | `/api/v1/market/jobs/:jobId` | Public | Chi tiết posting |
| `GET` | `/api/v1/market/reports` | Public | Danh sách market reports; `datasetType=real\|synthetic\|all` mặc định `real` (chế độ `real` loại bỏ báo cáo có lẫn dữ liệu mô phỏng; chế độ `all` tách riêng `realCount`/`syntheticCount`) |
| `POST` | `/api/v1/market/reports/:reportId/interpret` | Public | `AI-UC-02` diễn giải report (**deterministic tiếng Việt** V1, `market-summary-v1`, không gọi Ollama; trả kèm `meta.ai`) |
| `GET` | `/api/v1/market/taxonomy` | Public | Canonical roles, skills, aliases |
| `GET` | `/api/v1/market/taxonomy/admin` | `platform_admin` | Danh mục đầy đủ để quản trị (`includeDeprecated`) |
| `POST`/`PATCH` | `/api/v1/market/taxonomy/admin/roles` (`/:id`), `/admin/skills` (`/:id`) | `platform_admin` | Tạo, sửa vai trò và kỹ năng chuẩn |
| `POST`/`DELETE` | `/api/v1/market/taxonomy/admin/aliases` (`/:id`), `/admin/requirements` | `platform_admin` | Alias và yêu cầu kỹ năng của vai trò (quan hệ nhiều-nhiều) |
| `POST` | `/api/v1/market/taxonomy/admin/:kind/:id/deprecate` | `platform_admin` | Ngừng dùng một mục |
| `GET`/`POST`/`PATCH`/`DELETE` | `/api/v1/me/market/watchlists` (`/:watchlistId`, `/items`) | Bearer | CRUD watchlists cá nhân |
| `GET`/`POST`/`PATCH` | `/api/v1/admin/market/data-sources` (`/:sourceId`) | `platform_admin` | Quản trị nguồn dữ liệu & chuyển trạng thái |
| `POST` | `/api/v1/admin/market/import-batches` | `platform_admin` | Tạo batch import (`Idempotency-Key` bắt buộc) |
| `POST` | `/api/v1/admin/market/import-batches/:batchId/preview` | `platform_admin` | Upload/preview CSV (`<= 5 MB`, `<= 5,000` rows, payload fingerprint v1) |
| `POST` | `/api/v1/admin/market/import-batches/:batchId/confirm` | `platform_admin` | Commit atomic postings + deadlock retry `1213` bounded |
| `POST` | `/api/v1/admin/market/import-batches/:batchId/cancel` | `platform_admin` | Hủy batch chưa commit |
| `GET`/`POST` | `/api/v1/admin/market/taxonomy/proposals` (`/:id/review`, `/ai-suggest`) | `platform_admin` | Đề xuất & duyệt taxonomy (`AI-UC-01`: tùy chọn `local_ollama` `gemma3:1b-it-qat` với Low-RAM guard `1.5 GiB` + fallback tất định HTTP `200`, trả kèm `meta.ai`) |

> **Cách `ai-suggest` chọn gợi ý:** kỹ năng hoặc tên gọi đã có trong danh mục (và viết tắt quen thuộc như `JS`, `k8s`) được trả ngay từ danh mục, không gọi mô hình. Chức danh (có từ như Engineer, Developer, lập trình viên) được mô hình gán vào vai trò chuẩn gần nhất. Từ còn lại được coi là kỹ năng mới, không bao giờ bị ép thành vai trò. Mỗi gợi ý có `targetKind` (`ROLE` hoặc `SKILL`). Mọi gợi ý đều cần người duyệt.

> **Danh sách theo dõi:** Trên giao diện, tin cụ thể được thêm từ kết quả ô **Tìm việc làm để thêm** (để trống thì không tìm); vai trò và kỹ năng được thêm từ ô chọn riêng. Bấm vào mục đã lưu để mở lại: tin tuyển dụng mở trang chi tiết; vai trò hoặc kỹ năng mở trang việc làm đã lọc sẵn theo mục đó (cả dữ liệu thực tế và mô phỏng). Danh sách không gửi thông báo khi có tin mới.

> **Đồng bộ nguồn thật:** lệnh `data:sync` chỉ lưu tin và báo cáo từ nguồn đang hoạt động (`verified_active`). Nguồn gặp lần đầu được tạo ở trạng thái `candidate` và không lưu gì cho tới khi được thẩm định và kích hoạt. Mỗi lúc chỉ một lượt đồng bộ được chạy. Nguồn có giới hạn số lần gọi trong ngày (Remotive: 4 lần trong 24 giờ) sẽ được để lại khi đã đủ lượt; kết quả ghi ở `providersDeferred` kèm thời điểm được gọi lại.

> **Kích hoạt nguồn dữ liệu:** Kích hoạt một nguồn dữ liệu cần **người thứ hai**: Quản trị nền tảng đã tạo hoặc sửa phiếu thẩm định gần nhất không được tự kích hoạt (`403 SOURCE_SECOND_ADMIN_REQUIRED`); Quản trị nền tảng khác bấm kích hoạt. Áp dụng cả khi bật lại nguồn đang ẩn. Đăng ký, chấm, sửa, tạm ẩn, lưu trữ và từ chối vẫn chỉ cần một người. `GET /admin/market/data-sources/:sourceId` trả `needsAnotherAdminToActivate` cho người đang gọi.

> Nhập CSV (V1): `title` và `external_ref` (URL tin gốc) là hai trường bắt buộc; cột không cần nhập chọn `__skip__`. Cấp bậc không hợp lệ hoặc trường vượt độ dài được gắn `invalid` ngay ở bước xem trước (`INVALID_CAREER_LEVEL`, `FIELD_TOO_LONG`). Cột `role` và `skills_raw` được đối chiếu với danh mục đã duyệt; nhiều kỹ năng cách nhau bằng dấu phẩy, chấm phẩy, gạch đứng hoặc xuống dòng. Tên không có trong danh mục không bị bỏ âm thầm: bước xem trước trả cảnh báo `ROLE_NOT_RECOGNIZED` hoặc `SKILLS_NOT_RECOGNIZED` kèm tên đó, tin vẫn nhập được nhưng không gắn tên ấy. Nếu danh mục đổi giữa hai bước, bước xác nhận trả `409 IMPORT_TAXONOMY_CHANGED` và không ghi gì.
>
> Bước xác nhận bắt buộc gửi `{ "sourceKind": "real" | "synthetic" }`, là loại dữ liệu người nhập đã chọn. Nếu khác loại hiện tại của nguồn, máy chủ trả `409 IMPORT_SOURCE_KIND_MISMATCH` và không ghi gì. Bước này trả `committedRowCount` và `duplicateRowCount`; khi có kỹ năng được nhận ra, một báo cáo thị trường được tạo cho lượt nhập và phản hồi có thêm `reportCreated: true`. Bước này khóa dòng `data_sources` và kiểm tra trùng URL với `FOR UPDATE` để tránh ghi trùng khi chạy đồng thời. Một lượt nhập dùng chung một `Idempotency-Key` cho tạo, xem trước, xác nhận và hủy.

### 3.5. Personal Growth
- **Profile:** `GET /api/v1/profiles/:publicUserRef`, `GET`/`PATCH /api/v1/growth/profile`
  - Tiêu đề và phần giới thiệu có phạm vi riêng (`headlineVisibility`, `bioVisibility`). Chỉ giá trị `public_in_community` hiển thị cho người khác. Hồ sơ công khai mở được bởi chính chủ và người đang chung nhóm học tập; người khác nhận `404`. `GET .../posts` trả `authorPublicId` cho người đã đăng nhập để mở hồ sơ tác giả.
- **Skills & Evidence:** `GET`/`POST /api/v1/growth/skills`, `PATCH`/`DELETE /api/v1/growth/skills/:skillId`, `GET`/`POST /api/v1/growth/skills/:userSkillId/evidences`, `PATCH`/`DELETE .../evidences/:evidenceId`, `POST`/`DELETE .../evidences/:evidenceId/share` *(URL-only, private by default)*
- **Evidence Review:** `GET /api/v1/orgs/:orgId/evidence-reviews`, `POST /api/v1/orgs/:orgId/evidence-reviews/:evidenceId/decision` *(instructor/mentor)*
- **Skill Check:** `GET /api/v1/growth/skill-checks/:skillId`, `POST /api/v1/growth/skill-checks/:checkId/attempts` *(self-assessment reference only)*
- **Career Goals & Gap Analysis:** `GET`/`POST /api/v1/growth/career-goals`, `PATCH`/`DELETE /api/v1/growth/career-goals/:goalId`, `GET /api/v1/growth/gap-analysis`, `POST /api/v1/growth/gap-analysis/ai-explain`
  - `gap-analysis` trả `items` (đối chiếu yêu cầu chuẩn của vai trò) và `market { real, demo }`, mỗi phần là `{ sampleSize, skills[] { canonicalSkillId, name, postings, sharePct, inProfile, required } }`: tối đa 10 kỹ năng được nhắc nhiều nhất trong tin đang hiển thị của vai trò, từ tin thật và từ tin minh họa, không cộng gộp hai loại.
- **Roadmaps:** `GET`/`POST /api/v1/growth/roadmaps`, `PATCH`/`DELETE .../roadmaps/:roadmapId`, `GET`/`POST .../items`, `PUT .../items/order`, `PATCH`/`DELETE .../items/:itemId`
- **Private Journals & Consent:** `GET`/`POST /api/v1/growth/journals`, `PATCH`/`DELETE .../journals/:journalId`, `GET`/`POST .../consents`, `POST /api/v1/growth/consents/:consentId/revoke`, `GET /api/v1/orgs/:orgId/shared-journals`, `GET /api/v1/orgs/:orgId/shared-journals/:journalId`

### 3.6. Learning Support, Pulses & Exceptional Access
| Method | Path | Role | Mô tả |
|---|---|---|---|
| `GET`/`POST` | `/api/v1/growth/pulses` | Bearer | Pulse cá nhân: `confidenceLevel` (1–5), `difficultyLevel` (1–5), `progressNote`, `difficultTopic`, `needsHelp`; mọi trường đều tùy chọn nhưng cần ít nhất một câu trả lời |
| `GET`/`POST` | `/api/v1/orgs/:orgId/pulses` | `learner` của tổ chức | Pulse của chính người học; cần ít nhất một câu trả lời; server tự gắn lớp đang hoạt động tham gia gần nhất; vai trò khác nhận 403 |
| `POST` | `/api/v1/orgs/:orgId/feedback` | Org Member | Gửi feedback ẩn danh (`feedback_restricted_linkages` tách biệt); server tự gắn lớp đang hoạt động tham gia gần nhất cho báo cáo tổng hợp |
| `GET` | `/api/v1/orgs/:orgId/recipients?purpose=support_handler&q=` | `org_admin` | Danh sách người xử lý Support Case hợp lệ trong đúng tổ chức (`instructor`/`mentor`/`org_admin`, tài khoản & email đã xác minh, membership đang hoạt động); chỉ `userId`, `publicUserRef`, `displayName`; tối đa 20 |
| `GET` | `/api/v1/orgs/:orgId/recipients?purpose=proposal_owner&q=` | `instructor`/`org_admin` | Người có thể phụ trách đề xuất cải tiến: thành viên trong tổ chức đang hoạt động (không gồm người chỉ có vai trò `employer`), tài khoản đang hoạt động; chỉ `userId`, `displayName`; tối đa 20. Phê duyệt kiểm tra lại ở server |
| `GET` | `/api/v1/orgs/:orgId/recipients?q=` | Thành viên đang hoạt động (`learner`/`instructor`/`mentor`/`org_admin`) | Tối đa 20 `instructor`/`mentor` đủ điều kiện trong đúng tổ chức: `userId`, `publicUserRef`, `displayName` (không email). Lọc theo tên bằng `q`; không phân trang; `standard authenticated rate limit` |
| `GET` | `/api/v1/me/feedback-cases` | Sender | Theo dõi case của mình (kèm cờ `isAssigned` không lộ danh tính handler) |
| `POST` | `/api/v1/me/feedback-cases/:caseRef/verify-rate` | Sender | Xác minh/đánh giá sau xử lý (`action: "verify"` ở `responded`); đóng case (`action: "close"` kèm `reason`) ở `assigned`/`in_progress`/`responded` hoặc **rút phản hồi sớm** ở `received`/`classified` **chỉ khi chưa có handler (`assigned_handler_user_id IS NULL`)** (khóa `FOR UPDATE`) |
| `GET` | `/api/v1/orgs/:orgId/support-cases` (`/:caseRef`) | `org_admin`/`mentor`/`instructor` | Danh sách/chi tiết case (ẩn sender identity; `org_admin` thấy thêm `assignedHandlerPublicId`, `assignedHandlerDisplayName`). `withdrawn` là `true` khi người gửi rút lại trước lúc có người xử lý. Lịch sử ghi vai trò, tên và thời điểm của người xử lý; bước của người gửi chỉ có tháng |
| `PATCH` | `/api/v1/orgs/:orgId/support-cases/:caseRef/assign` | Handler (`{}`) hoặc `org_admin` (`{ assigneePublicId, reason }`) | `{}`: tự nhận xử lý theo luồng cũ. `{ assigneePublicId, reason }`: **chỉ `org_admin`** phân công/phân công lại cho `instructor`/`mentor`/`org_admin` active+verified trong đúng tổ chức ở trạng thái `received`/`classified`/`assigned`/`in_progress` (từ chối gán trùng handler cũ; nếu người được gán chính là người gửi thì phản hồi vẫn như bình thường để không lộ danh tính, nhưng người đó nhận `403 RECUSAL_REQUIRED` khi xử lý; lưu lịch sử `case_status_history` + audit `SUPPORT_CASE_REASSIGNED`) |
| `POST` | `/api/v1/orgs/:orgId/support-cases/:caseRef/{transition,responses}` | Handler | Chuyển trạng thái, phản hồi |
| `POST` | `/api/v1/admin/support/cases/:caseRef/exceptional-access` | `platform_admin` + Step-Up | Mở danh tính ngoại lệ bằng **single-use hash-only `approvalRef`** |
| `PATCH` | `/api/v1/admin/support/cases/:caseRef/audience` | `platform_admin` + Step-Up | Thu hẹp phạm vi audience (chỉ monotonic narrowing) |

### 3.7. Education Hierarchy & Intelligence
Mounted under `/api/v1/orgs`:
- **Hierarchy** (`org_admin`; màn hình: `/orgs/:orgId/admin/education-structure`):
  - `GET`/`POST .../education/units`; `PATCH .../units/:unitId`; `POST .../units/:unitId/archive`
  - `GET`/`POST .../education/programs`; `PATCH .../programs/:programId`; `POST .../programs/:programId/archive`
  - `GET`/`POST .../education/cohorts`; `PATCH .../cohorts/:cohortId`; `POST .../cohorts/:cohortId/archive`
  - `GET`/`POST .../cohorts/:cohortId/members`; `POST .../members/:membershipId/revoke` *(thêm lại người đã bị gỡ thì khôi phục đúng bản ghi cũ và giữ lịch sử; người đang học trả `409 DUPLICATE_RESOURCE`)*
  - `GET`/`POST .../cohorts/:cohortId/instructors`; `POST .../instructors/:assignmentId/revoke`
  - Thêm người vào khóa: gửi `userId` hoặc `orgMembershipId` (mã thành viên trong tổ chức), không gửi cả hai. Danh sách người học và giảng viên trả kèm `displayName`.
- **Analytics:**
  - `GET /api/v1/orgs/:orgId/education/reports` (`reportCode`, `periodBucket`, `correctionVersion`, `cohortId`/`cohortIds`)
  - `GET /api/v1/orgs/:orgId/education/topics`
  - `POST /api/v1/orgs/:orgId/education/snapshots` *(persist `aggregate_snapshots` chỉ khi phục vụ Improvement Proposal)*
- **Proposals & YSWD:**
  - `GET`/`POST /api/v1/orgs/:orgId/improvement-proposals`; `GET`/`PATCH .../:proposalId` (chuyển trạng thái qua `PATCH`, 8 trạng thái); `POST .../:proposalId/reviews` (`decision`: `approve`, `reject`, `recuse`; `reason`) cho đề xuất không rõ người viết
  - `GET`/`POST /api/v1/orgs/:orgId/you-said-we-did`; `PATCH .../:itemId` (công bố qua `PATCH`)

### 3.8. Learning Community & Moderation
| Method | Path | Auth / Role | Mô tả |
|---|---|---|---|
| `GET` | `/api/v1/community/charter` | Public | Quy tắc Community Charter |
| `GET` | `/api/v1/community/groups` | Public | Danh sách study groups công khai |
| `GET`/`POST` | `/api/v1/community/groups/mine`, `/groups` | Bearer | Nhóm của tôi / tạo nhóm mới |
| `GET`/`PATCH` | `/api/v1/community/groups/:groupId` | Optional / `group_owner` | Xem / sửa nhóm |
| `POST` | `/api/v1/community/groups/:groupId/{join,leave}` | Bearer | Tham gia / rời nhóm |
| `POST` | `/api/v1/community/groups/:groupId/members/:userId/ownership` | `group_owner` | Chuyển quyền chủ nhóm cho một thành viên đang hoạt động; chủ cũ thành `group_moderator` |
| `POST` | `/api/v1/community/groups/:groupId/archive` | `group_owner` | Lưu trữ nhóm (ẩn khỏi danh sách, giữ dữ liệu). Còn báo cáo chờ xử lý thì trả `409 STATE_CONFLICT` |
| `GET` | `/api/v1/community/groups/:groupId/join-requests` | `group_owner` | Yêu cầu tham gia đang chờ của nhóm `restricted` (`limit`, `offset`) |
| `GET`/`PATCH` | `/api/v1/community/groups/:groupId/members` (`/:userId/status`, `/:userId/role`) | `group_owner` | Duyệt thành viên / gán-thu hồi `group_moderator` |
| `GET`/`POST` | `/api/v1/community/groups/:groupId/posts` (`/:postId/comments`) | Optional / Bearer | Bài viết & bình luận `depth=1/2` |
| `PUT`/`DELETE` | `/api/v1/community/groups/:groupId/items/:type/:id/reaction` | Bearer | Thêm/cập nhật/xóa reaction (`LIKE`, `HELPFUL`, `INSIGHTFUL`, `THANKS`). `GET .../posts` trả kèm `viewerReaction` theo từng user để UI đồng bộ `aria-pressed` và toggle-off `DELETE`. |
| `POST` | `/api/v1/community/reports` | Member | Báo cáo bài viết/bình luận |
| `GET`/`POST` | `/api/v1/community/groups/:groupId/moderation-queue` & `/api/v1/admin/moderation-queue` | `group_moderator` / `platform_moderator` | Hàng đợi kiểm duyệt (ẩn danh người báo cáo). `pagination.overdueTotal` là số báo cáo quá hạn trong cả hàng đợi (`0` ở `view=hidden`). `?view=hidden` liệt kê nội dung đang bị ẩn hoặc gỡ để khôi phục; nội dung do kiểm duyệt nền tảng ẩn chỉ cấp nền tảng khôi phục được |
| `POST` | `/api/v1/community/groups/:groupId/reports/:reportId/action` & `/api/v1/admin/reports/:reportId/action` | `group_moderator` / `platform_moderator` | Xử lý một báo cáo vi phạm |
| `POST` | `/api/v1/community/groups/:groupId/reports/:reportId/claim` & `/api/v1/admin/reports/:reportId/claim` | `group_moderator` / `platform_moderator` | Nhận xử lý một báo cáo đang chờ; `severity` (`normal`, `high`) tùy chọn. Báo cáo đang do người khác giữ trả `409 REPORT_ALREADY_CLAIMED`, trừ khi gửi `takeOver: true` |

### 3.9. Onboarding & Contextual Dismissals
| Method | Path | Auth | Mô tả |
|---|---|---|---|
| `GET` | `/api/v1/onboarding/active` | Bearer | Trả trạng thái tour, checklist & contextual hints theo context (`?orgId=...`) |
| `PATCH` | `/api/v1/onboarding/progress` | Bearer | Cập nhật `complete_step`, `skip_step`, `dismiss_major_tour`, `replay` |
| `POST` | `/api/v1/onboarding/contextual-dismissals` | Bearer | Lưu tắt contextual hint theo user + context scope |

---

## 4. Phân trang, tìm kiếm, lọc và sắp xếp (đúng như mã hiện tại)

Các danh sách nghiệp vụ dùng chung `q` (tối đa 100 ký tự), `sortBy` (danh sách cho phép), `sortOrder` = `asc`\|`desc`, `limit` 1–100 (mặc định 20), `offset`. Phản hồi có `pagination` = `{ limit, offset, total, hasMore }`. Tham số ngoài danh sách cho phép trả 422. Không gửi tham số nào thì phản hồi giữ như trước; không trộn `cursor` với các tham số này.

| Danh sách | Tìm trong | `sortBy` | Lọc |
|---|---|---|---|
| `GET /growth/skills` | tên, mã kỹ năng | `name`, `level`, `createdAt` | `proficiencyLevel`, `verificationStatus` |
| `GET /growth/career-goals` | tên, mã vai trò | `updatedAt`, `targetDate`, `role` | `status` |
| `GET /growth/roadmaps` | tiêu đề | `updatedAt`, `createdAt`, `title` | — |
| `GET /growth/journals` | tiêu đề, nội dung | `createdAt`, `updatedAt`, `title` | — |
| Hàng đợi duyệt minh chứng | tiêu đề, kỹ năng, người học | `createdAt`, `title` | — |
| Đề xuất cải tiến | tiêu đề, mô tả vấn đề | `createdAt`, `updatedAt`, `title`, `status` | `status` |
| You said, we did | tiêu đề, nội dung | `publishedAt`, `updatedAt`, `title` | `status` |
| Đơn vị, chương trình, cohort | mã, tên | `name`, `code`, `createdAt` | — |
| Thành viên, giảng viên cohort | — | `createdAt`, `status` | — |
| Nhóm công khai, nhóm của tôi | tên, chủ đề, mô tả | `createdAt`, `name`, `members` | `topic`; `visibility` (nhóm của tôi) |
| Thành viên nhóm | tên hiển thị | `name`, `role` | `role` |
| Bài viết trong nhóm | tiêu đề, nội dung, tác giả | `createdAt`, `title` | `postType` |
| Hàng đợi kiểm duyệt | nội dung bị báo cáo, tác giả | `createdAt`, `reason` | `targetType`, `reason` |
| Hàng đợi hỗ trợ | mã, chủ đề, nội dung | `createdAt`, `topic`, `status` | `status` |
| `GET /me/feedback-cases` | mã, chủ đề, nội dung | `submittedAt`, `topic`, `status` | `status` |
| `GET /orgs/:orgId/shared-journals` | tiêu đề, người học | `sharedAt`, `title` | — |
| Learning pulses | ghi chú, chủ đề khó | `submittedAt`, `confidence` | — |
| Thành viên tổ chức | tên, email | `name`, `email` | — (`roleCounts=1` trả số theo vai trò) |
| Audit logs | hành động, đối tượng | `createdAt`, `actionType` | `dateFrom`, `dateTo`, `actionType`, `outcome` |
| `GET /me/market/watchlists` | tên | `createdAt`, `name` | — |
| `GET /market/reports` | vai trò, phạm vi, nguồn gốc | `generatedAt`, `role`, `sampleSize` | — |
| Nguồn dữ liệu (quản trị) | tên | `createdAt`, `name`, `status` | `status` |
| Đề xuất từ vựng | thuật ngữ | `createdAt`, `term` | `kind` |

Ngoại lệ về `limit` và `offset`:

- Thành viên tổ chức và Audit logs chỉ nhận `limit` bằng 20 hoặc 100; phản hồi của Audit logs không có `hasMore` (tính từ `total`).
- Một số danh sách đã có `limit` riêng từ trước (ví dụ hàng đợi minh chứng, watchlists, báo cáo thị trường): chỉ gửi `limit`/`offset` thì `offset` bị bỏ qua. Muốn sang trang phải gửi kèm ít nhất `q`, `sortBy`, `sortOrder` hoặc một bộ lọc (giao diện luôn gửi `sortBy`). Báo cáo thị trường khi chỉ gửi `limit` nhận tối đa 20.

Ba danh sách có hợp đồng riêng, giữ nguyên:

| Danh sách | Tham số |
|---|---|
| `GET /market/jobs` | `cursor`, `limit`, `q`, bộ lọc thị trường, `sortBy` = `collectedAt`\|`title`, `sortOrder` |
| `GET /admin/users` | `limit`, `offset`, `search`, `status`, `emailVerified`, `platformRole`, `sort`, `direction` |
| `GET /admin/orgs` | `limit`, `offset`, `search`, `status`, `sort`, `direction` |

Danh sách tra cứu và phụ trợ (từ điển chuẩn, hiến chương, mục trong lộ trình, bình luận, minh chứng của một kỹ năng, chia sẻ nhật ký, onboarding) không phân trang theo cơ chế này.

---

## 5. Mẫu request và response

Lấy từ một bản cài sạch với dữ liệu demo ngày 25/12/2026; chuỗi dài được rút gọn, token và mật khẩu thay bằng `<…>`. Mọi yêu cầu cần `Origin` hợp lệ và `X-CSRF-Protection: 1`; yêu cầu ghi nên kèm `Idempotency-Key`.

### Đăng nhập

`POST /api/v1/auth/login`

Body:

```json
{
  "email": "learner-a01@example.test",
  "password": "<…>"
}
```

Trả về `200`:

```json
{
  "data": {
    "accessToken": "<…>",
    "tokenType": "<…>",
    "expiresIn": 900,
    "user": {
      "publicId": "00000000-0000-4000-8000-000000000011",
      "email": "learner-a01@example.test",
      "displayName": "Demo Learner A01",
      "status": "active"
    },
    "platformRoles": [],
    "orgContexts": [
      {
        "organizationPublicId": "00000000-0000-4000-8000-000000000101",
        "slug": "demo-academy-active",
        "name": "Demo Tech Academy (Active)",
        "organizationStatus": "approved",
        "permissionVersion": "1",
        "roles": [
          "learner"
        ]
      }
    ]
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.090Z"
  }
}
```

### Gửi phản hồi ẩn danh

`POST /api/v1/orgs/:orgId/feedback`

Body:

```json
{
  "audienceScope": "anonymous_mode",
  "targetRecipientId": "00000000-0000-4000-8000-000000000005",
  "topic": "Nhịp độ bài tập",
  "body": "Em mong có thêm ví dụ.",
  "disclosureConfirmed": true,
  "cohortId": null
}
```

Trả về `201`:

```json
{
  "data": {
    "caseRef": "b0d729c8-43d2-4fd8-8d72-67939a942dea",
    "status": "received"
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.490Z"
  }
}
```

### Hàng đợi của người xử lý (phân trang)

`GET /api/v1/orgs/:orgId/support-cases?limit=1&sortBy=createdAt&sortOrder=desc`

Trả về `200`:

```json
{
  "data": [
    {
      "caseRef": "00000000-0000-4000-8000-000000000540",
      "status": "closed",
      "topic": "Bất đồng bộ",
      "body": "DEMO: Góp ý ẩn danh về nhịp độ học của lớp.",
      "displayPeriodBucket": "2026-11",
      "withdrawn": false
    }
  ],
  "pagination": {
    "limit": 1,
    "offset": 0,
    "total": 37,
    "hasMore": true
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.531Z"
  }
}
```

### Phân loại hồ sơ

`POST /api/v1/orgs/:orgId/support-cases/:caseRef/transition`

Body:

```json
{
  "nextStatus": "classified"
}
```

Trả về `200`:

```json
{
  "data": {
    "caseRef": "b0d729c8-43d2-4fd8-8d72-67939a942dea",
    "status": "classified"
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.561Z"
  }
}
```

### Trả lời người gửi

`POST /api/v1/orgs/:orgId/support-cases/:caseRef/responses`

Body:

```json
{
  "body": "Tuần sau sẽ có thêm ví dụ."
}
```

Trả về `201`:

```json
{
  "data": {
    "caseRef": "b0d729c8-43d2-4fd8-8d72-67939a942dea",
    "status": "responded"
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.666Z"
  }
}
```

### Người gửi xác nhận đã giải quyết

`POST /api/v1/me/feedback-cases/:caseRef/verify-rate`

Body:

```json
{
  "action": "verify",
  "rating": 5
}
```

Trả về `200`:

```json
{
  "data": {
    "caseRef": "b0d729c8-43d2-4fd8-8d72-67939a942dea",
    "status": "verified",
    "rating": 5
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.691Z"
  }
}
```

### Sai quyền

`GET /api/v1/orgs/:orgId/support-cases`

Trả về `403`:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Required organization role missing",
    "requestId": "<uuid>"
  }
}
```

### Thiếu token

`GET /api/v1/growth/journals`

Trả về `401`:

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Bearer access token is required",
    "requestId": "<uuid>"
  }
}
```

### Tạo nhật ký (CRUD)

`POST /api/v1/growth/journals`

Body:

```json
{
  "title": "Tuần này",
  "body": "Đã ôn JOIN."
}
```

Trả về `201`:

```json
{
  "data": {
    "id": "7",
    "title": "Tuần này",
    "body": "Đã ôn JOIN.",
    "isPrivate": true,
    "createdAt": "2026-12-25T15:44:48.741Z",
    "updatedAt": "2026-12-25T15:44:48.741Z"
  },
  "meta": {
    "requestId": "<uuid>",
    "timestampUtc": "2026-12-25T15:44:48.745Z"
  }
}
```

---

## Danh sách đầy đủ endpoint (sinh tự động)

`:tên` là tham số đường dẫn. Quyền và hợp đồng chi tiết xem các mục ở trên.

| Method | Đường dẫn |
|---|---|
| GET | `/api/v1/admin/governance` |
| GET | `/api/v1/admin/market/data-sources` |
| POST | `/api/v1/admin/market/data-sources` |
| GET | `/api/v1/admin/market/data-sources/:sourceId` |
| PATCH | `/api/v1/admin/market/data-sources/:sourceId` |
| POST | `/api/v1/admin/market/import-batches` |
| POST | `/api/v1/admin/market/import-batches/:batchId/cancel` |
| POST | `/api/v1/admin/market/import-batches/:batchId/confirm` |
| POST | `/api/v1/admin/market/import-batches/:batchId/preview` |
| GET | `/api/v1/admin/market/taxonomy/proposals` |
| POST | `/api/v1/admin/market/taxonomy/proposals` |
| POST | `/api/v1/admin/market/taxonomy/proposals/:id/review` |
| POST | `/api/v1/admin/market/taxonomy/proposals/ai-suggest` |
| GET | `/api/v1/admin/moderation-queue` |
| GET | `/api/v1/admin/orgs` |
| POST | `/api/v1/admin/orgs` |
| GET | `/api/v1/admin/orgs/:orgId/org-admins` |
| POST | `/api/v1/admin/orgs/:orgId/org-admins` |
| POST | `/api/v1/admin/orgs/:orgId/org-admins/revoke` |
| PATCH | `/api/v1/admin/orgs/:orgId/status` |
| POST | `/api/v1/admin/platform-role-requests` |
| POST | `/api/v1/admin/platform-role-requests/:id/decision` |
| POST | `/api/v1/admin/reports/:reportId/action` |
| POST | `/api/v1/admin/reports/:reportId/claim` |
| POST | `/api/v1/admin/security-incidents/:id/review` |
| PATCH | `/api/v1/admin/support/cases/:caseRef/audience` |
| POST | `/api/v1/admin/support/cases/:caseRef/exceptional-access` |
| GET | `/api/v1/admin/users` |
| GET | `/api/v1/admin/users/:userId/closure-successors` |
| PATCH | `/api/v1/admin/users/:userId/platform-roles` |
| PATCH | `/api/v1/admin/users/:userId/status` |
| POST | `/api/v1/auth/login` |
| POST | `/api/v1/auth/logout` |
| POST | `/api/v1/auth/logout-all` |
| POST | `/api/v1/auth/password-reset/confirm` |
| POST | `/api/v1/auth/password-reset/request` |
| POST | `/api/v1/auth/refresh` |
| POST | `/api/v1/auth/register` |
| POST | `/api/v1/auth/verify-email` |
| POST | `/api/v1/auth/verify-email/resend` |
| GET | `/api/v1/community/charter` |
| GET | `/api/v1/community/groups` |
| POST | `/api/v1/community/groups` |
| GET | `/api/v1/community/groups/:groupId` |
| PATCH | `/api/v1/community/groups/:groupId` |
| POST | `/api/v1/community/groups/:groupId/archive` |
| DELETE | `/api/v1/community/groups/:groupId/items/:type/:id/reaction` |
| PUT | `/api/v1/community/groups/:groupId/items/:type/:id/reaction` |
| POST | `/api/v1/community/groups/:groupId/join` |
| GET | `/api/v1/community/groups/:groupId/join-requests` |
| POST | `/api/v1/community/groups/:groupId/leave` |
| GET | `/api/v1/community/groups/:groupId/members` |
| POST | `/api/v1/community/groups/:groupId/members/:userId/ownership` |
| PATCH | `/api/v1/community/groups/:groupId/members/:userId/role` |
| PATCH | `/api/v1/community/groups/:groupId/members/:userId/status` |
| GET | `/api/v1/community/groups/:groupId/moderation-queue` |
| GET | `/api/v1/community/groups/:groupId/posts` |
| POST | `/api/v1/community/groups/:groupId/posts` |
| GET | `/api/v1/community/groups/:groupId/posts/:postId/comments` |
| POST | `/api/v1/community/groups/:groupId/posts/:postId/comments` |
| POST | `/api/v1/community/groups/:groupId/reports/:reportId/action` |
| POST | `/api/v1/community/groups/:groupId/reports/:reportId/claim` |
| GET | `/api/v1/community/groups/mine` |
| POST | `/api/v1/community/reports` |
| GET | `/api/v1/growth/career-goals` |
| POST | `/api/v1/growth/career-goals` |
| DELETE | `/api/v1/growth/career-goals/:goalId` |
| PATCH | `/api/v1/growth/career-goals/:goalId` |
| POST | `/api/v1/growth/consents/:consentId/revoke` |
| GET | `/api/v1/growth/gap-analysis` |
| POST | `/api/v1/growth/gap-analysis/ai-explain` |
| GET | `/api/v1/growth/journals` |
| POST | `/api/v1/growth/journals` |
| DELETE | `/api/v1/growth/journals/:journalId` |
| PATCH | `/api/v1/growth/journals/:journalId` |
| GET | `/api/v1/growth/journals/:journalId/consents` |
| POST | `/api/v1/growth/journals/:journalId/consents` |
| GET | `/api/v1/growth/profile` |
| PATCH | `/api/v1/growth/profile` |
| GET | `/api/v1/growth/pulses` |
| POST | `/api/v1/growth/pulses` |
| GET | `/api/v1/growth/roadmaps` |
| POST | `/api/v1/growth/roadmaps` |
| DELETE | `/api/v1/growth/roadmaps/:roadmapId` |
| PATCH | `/api/v1/growth/roadmaps/:roadmapId` |
| GET | `/api/v1/growth/roadmaps/:roadmapId/items` |
| POST | `/api/v1/growth/roadmaps/:roadmapId/items` |
| DELETE | `/api/v1/growth/roadmaps/:roadmapId/items/:itemId` |
| PATCH | `/api/v1/growth/roadmaps/:roadmapId/items/:itemId` |
| PUT | `/api/v1/growth/roadmaps/:roadmapId/items/order` |
| POST | `/api/v1/growth/skill-checks/:checkId/attempts` |
| GET | `/api/v1/growth/skill-checks/:skillId` |
| GET | `/api/v1/growth/skills` |
| POST | `/api/v1/growth/skills` |
| DELETE | `/api/v1/growth/skills/:skillId` |
| PATCH | `/api/v1/growth/skills/:skillId` |
| GET | `/api/v1/growth/skills/:skillId/evidences` |
| POST | `/api/v1/growth/skills/:userSkillId/evidences` |
| DELETE | `/api/v1/growth/skills/:userSkillId/evidences/:evidenceId` |
| PATCH | `/api/v1/growth/skills/:userSkillId/evidences/:evidenceId` |
| DELETE | `/api/v1/growth/skills/:userSkillId/evidences/:evidenceId/share` |
| POST | `/api/v1/growth/skills/:userSkillId/evidences/:evidenceId/share` |
| GET | `/api/v1/healthz` |
| GET | `/api/v1/market/jobs` |
| GET | `/api/v1/market/jobs/:jobId` |
| GET | `/api/v1/market/reports` |
| POST | `/api/v1/market/reports/:reportId/interpret` |
| GET | `/api/v1/market/taxonomy` |
| GET | `/api/v1/market/taxonomy/admin` |
| POST | `/api/v1/market/taxonomy/admin/:kind/:id/deprecate` |
| POST | `/api/v1/market/taxonomy/admin/aliases` |
| DELETE | `/api/v1/market/taxonomy/admin/aliases/:id` |
| DELETE | `/api/v1/market/taxonomy/admin/requirements` |
| POST | `/api/v1/market/taxonomy/admin/requirements` |
| POST | `/api/v1/market/taxonomy/admin/roles` |
| PATCH | `/api/v1/market/taxonomy/admin/roles/:id` |
| POST | `/api/v1/market/taxonomy/admin/skills` |
| PATCH | `/api/v1/market/taxonomy/admin/skills/:id` |
| GET | `/api/v1/me/contexts` |
| POST | `/api/v1/me/contexts/roles-seen` |
| GET | `/api/v1/me/feedback-cases` |
| POST | `/api/v1/me/feedback-cases/:caseRef/verify-rate` |
| GET | `/api/v1/me/market/watchlists` |
| POST | `/api/v1/me/market/watchlists` |
| DELETE | `/api/v1/me/market/watchlists/:watchlistId` |
| GET | `/api/v1/me/market/watchlists/:watchlistId` |
| PATCH | `/api/v1/me/market/watchlists/:watchlistId` |
| POST | `/api/v1/me/market/watchlists/:watchlistId/items` |
| DELETE | `/api/v1/me/market/watchlists/:watchlistId/items/:itemId` |
| GET | `/api/v1/onboarding/active` |
| POST | `/api/v1/onboarding/contextual-dismissals` |
| PATCH | `/api/v1/onboarding/progress` |
| GET | `/api/v1/orgs/:orgId/audit-logs` |
| GET | `/api/v1/orgs/:orgId/education/cohorts` |
| POST | `/api/v1/orgs/:orgId/education/cohorts` |
| PATCH | `/api/v1/orgs/:orgId/education/cohorts/:cohortId` |
| POST | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/archive` |
| GET | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/instructors` |
| POST | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/instructors` |
| POST | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/instructors/:assignmentId/revoke` |
| GET | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/members` |
| POST | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/members` |
| POST | `/api/v1/orgs/:orgId/education/cohorts/:cohortId/members/:membershipId/revoke` |
| GET | `/api/v1/orgs/:orgId/education/programs` |
| POST | `/api/v1/orgs/:orgId/education/programs` |
| PATCH | `/api/v1/orgs/:orgId/education/programs/:programId` |
| POST | `/api/v1/orgs/:orgId/education/programs/:programId/archive` |
| GET | `/api/v1/orgs/:orgId/education/reports` |
| POST | `/api/v1/orgs/:orgId/education/snapshots` |
| GET | `/api/v1/orgs/:orgId/education/topics` |
| GET | `/api/v1/orgs/:orgId/education/units` |
| POST | `/api/v1/orgs/:orgId/education/units` |
| PATCH | `/api/v1/orgs/:orgId/education/units/:unitId` |
| POST | `/api/v1/orgs/:orgId/education/units/:unitId/archive` |
| GET | `/api/v1/orgs/:orgId/evidence-reviews` |
| POST | `/api/v1/orgs/:orgId/evidence-reviews/:evidenceId/decision` |
| POST | `/api/v1/orgs/:orgId/feedback` |
| GET | `/api/v1/orgs/:orgId/improvement-proposals` |
| POST | `/api/v1/orgs/:orgId/improvement-proposals` |
| GET | `/api/v1/orgs/:orgId/improvement-proposals/:proposalId` |
| PATCH | `/api/v1/orgs/:orgId/improvement-proposals/:proposalId` |
| POST | `/api/v1/orgs/:orgId/improvement-proposals/:proposalId/reviews` |
| GET | `/api/v1/orgs/:orgId/members` |
| POST | `/api/v1/orgs/:orgId/members` |
| DELETE | `/api/v1/orgs/:orgId/members/:membershipId` |
| PATCH | `/api/v1/orgs/:orgId/members/:membershipId/roles` |
| POST | `/api/v1/orgs/:orgId/members/:membershipId/shares` |
| POST | `/api/v1/orgs/:orgId/members/:membershipId/shares/revoke` |
| POST | `/api/v1/orgs/:orgId/members/me/leave` |
| GET | `/api/v1/orgs/:orgId/pulses` |
| POST | `/api/v1/orgs/:orgId/pulses` |
| GET | `/api/v1/orgs/:orgId/recipients` |
| GET | `/api/v1/orgs/:orgId/shared-journals` |
| GET | `/api/v1/orgs/:orgId/shared-journals/:journalId` |
| GET | `/api/v1/orgs/:orgId/support-cases` |
| GET | `/api/v1/orgs/:orgId/support-cases/:caseRef` |
| PATCH | `/api/v1/orgs/:orgId/support-cases/:caseRef/assign` |
| POST | `/api/v1/orgs/:orgId/support-cases/:caseRef/responses` |
| POST | `/api/v1/orgs/:orgId/support-cases/:caseRef/transition` |
| GET | `/api/v1/orgs/:orgId/you-said-we-did` |
| POST | `/api/v1/orgs/:orgId/you-said-we-did` |
| PATCH | `/api/v1/orgs/:orgId/you-said-we-did/:itemId` |
| GET | `/api/v1/platform-admin/audit-logs` |
| GET | `/api/v1/profiles/:publicUserRef` |
| GET | `/api/v1/readyz` |
| POST | `/api/v1/users/me/delete-request` |
