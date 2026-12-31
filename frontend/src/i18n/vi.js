import { t } from './locale.js';

/**
 * Shared labels and error messages, written in Vietnamese and translated through `t()`.
 */

export const LOCALE = 'vi';

export const GLOSSARY_VI = Object.freeze({
  brand: 'LearnLoop',
  personalWorkspace: t('Không gian cá nhân'),
  market: t('Thị trường IT'),
  personalGrowth: t('Phát triển cá nhân'),
  learningSupport: t('Hỗ trợ học tập'),
  education: t('Giáo dục'),
  yswd: t('Bạn nói – Chúng tôi thực hiện'),
  community: t('Cộng đồng học tập'),
  platformAdmin: t('Quản trị nền tảng'),
  privateJournal: t('Nhật ký cá nhân'),
  sharedJournal: t('Nhật ký được chia sẻ'),
  evidence: t('Minh chứng'),
  skillCheck: t('Tự kiểm tra kỹ năng'),
  gapAnalysis: t('Phân tích khoảng trống kỹ năng'),
  roadmap: t('Lộ trình học tập'),
  proposal: t('Đề xuất cải tiến'),
  moderation: t('Kiểm duyệt'),
  auditLog: t('Nhật ký kiểm toán'),
  watchlist: t('Danh sách theo dõi'),
  taxonomy: t('Từ điển kỹ năng & vai trò IT'),
});

/** Display labels for improvement proposal statuses; keys are the API enum values and never change. */
export const PROPOSAL_STATUS_VI = Object.freeze({
  draft: t('Bản nháp'),
  under_review: t('Đang xem xét'),
  approved: t('Đã phê duyệt'),
  rejected: t('Đã từ chối'),
  deferred: t('Tạm hoãn'),
  in_progress: t('Đang triển khai'),
  implemented: t('Đã triển khai'),
  outcome_reviewed: t('Đã đánh giá kết quả'),
});

/** Display labels for You Said-We Did statuses; keys are the API enum values and never change. */
export const YSWD_STATUS_VI = Object.freeze({
  received: t('Đã tiếp nhận'),
  under_review: t('Đang xem xét'),
  action_taken: t('Đã thực hiện'),
  not_implemented: t('Chưa thực hiện'),
});

export const ERROR_MESSAGES_VI = Object.freeze({
  HIERARCHY_IN_USE: t('Còn mục đang dùng mục này. Hãy lưu trữ hoặc chuyển chúng sang nơi khác trước.'),
  PROPOSAL_OWNER_ONLY: t('Chỉ người phụ trách đề xuất mới làm được bước này.'),
  PROPOSAL_NOT_IMPLEMENTED: t('Đề xuất liên kết chưa làm xong nên chưa công bố là đã thực hiện được.'),
  PROPOSAL_ALREADY_IMPLEMENTED: t('Đề xuất liên kết đã làm xong nên không thể ghi là chưa thực hiện.'),
  FEATURE_DISABLED: t('Tính năng này đang tắt trong phiên bản hiện tại.'),
  FIELD_TOO_LONG: t('Nội dung quá dài. Vui lòng rút ngắn.'),
  GROUP_OWNER_SUCCESSOR_REQUIRED: t('Có nhóm học tập cần chọn chủ mới trước. Hãy tải lại rồi chọn người tiếp quản từng nhóm.'),
  GROUP_NAME_IN_USE: t('Tổ chức này đã có một nhóm đang hoạt động trùng tên. Hãy đổi tên cho dễ phân biệt, hoặc bấm lại để vẫn dùng tên này.'),
  GROUP_OWNER_OFFER_PENDING: t('Đã có một lời mời làm chủ nhóm đang chờ. Hãy hủy lời mời đó trước.'),
  GROUP_MEMBER_BLOCKED: t('Bạn không tham gia được nhóm này. Hãy liên hệ chủ nhóm nếu cần.'),
  CONTENT_UNDER_REVIEW: t('Nội dung này đang có báo cáo chờ xử lý nên chưa sửa hay xóa được.'),
  INVALID_GROUP_OWNER_SUCCESSOR: t('Người nhận quyền chủ nhóm phải là thành viên đang hoạt động của nhóm.'),
  INVALID_CALENDAR_DATE: t('Ngày không hợp lệ.'),
  DATE_IN_PAST: t('Ngày này đã qua. Hãy chọn hôm nay hoặc một ngày sau đó.'),
  DATE_IN_FUTURE: t('Ngày hoàn thành không được ở tương lai.'),
  INTERNAL_URL: t('Không dùng được liên kết tới máy nội bộ. Hãy dùng liên kết công khai.'),
  INVALID_TIMESTAMP: t('Thời gian không hợp lệ.'),
  INVALID_CAREER_LEVEL: t('Cấp độ nghề nghiệp không hợp lệ.'),
  INVALID_FEEDBACK_RECIPIENT: t('Người nhận phản hồi không hợp lệ. Vui lòng chọn lại.'),
  INVALID_REFERENCE: t('Mục được chọn không còn hợp lệ. Vui lòng tải lại trang.'),
  INVALID_RESET_TOKEN: t('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.'),
  MEMBERSHIP_ALREADY_REVOKED: t('Thành viên này đã được gỡ trước đó.'),
  ONBOARDING_VERSION_STALE: t('Phần hướng dẫn đã được cập nhật. Vui lòng tải lại trang.'),
  RATE_LIMITED: t('Bạn đã thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.'),
  RESOURCE_CONFLICT: t('Dữ liệu vừa thay đổi hoặc bị trùng. Vui lòng tải lại trang.'),
  SELF_REVOCATION_FORBIDDEN: t('Bạn không thể tự gỡ quyền của chính mình.'),
  SESSION_EXPIRED: t('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'),
  IMPORT_SOURCE_KIND_MISMATCH: t('Loại dữ liệu của nguồn đã thay đổi nên chưa ghi tin nào. Hãy hủy lô này rồi chọn lại nguồn.'),
  IMPORT_TAXONOMY_CHANGED: t('Danh mục vai trò hoặc kỹ năng vừa thay đổi sau khi xem trước. Hãy hủy lô này rồi nhập lại tệp để đối chiếu lại.'),
  INVALID_CREDENTIALS: t('Email hoặc mật khẩu chưa chính xác.'),
  TOKEN_EXPIRED: t('Phiên đăng nhập đã được làm mới. Vui lòng kiểm tra và gửi lại.'),
  TOKEN_INVALID_OR_EXPIRED: t('Liên kết hoặc phiên xác thực không hợp lệ hoặc đã hết hạn.'),
  SESSION_REVOKED: t('Phiên đăng nhập đã bị thu hồi. Vui lòng đăng nhập lại.'),
  TOKEN_REUSE_DETECTED: t('Phát hiện sử dụng lại phiên cũ. Vui lòng đăng nhập lại để bảo vệ tài khoản.'),
  VALIDATION_ERROR: t('Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.'),
  UNSAFE_URL_SCHEME: t('Liên kết phải bắt đầu bằng http:// hoặc https://.'),
  NOT_YOUR_CLASS: t('Hãy chọn một khóa bạn đang học.'),
  CLASS_REQUIRED: t('Hãy chọn khóa mà nội dung này nói về.'),
  ORG_NAME_IN_USE: t('Đã có tổ chức trùng tên. Nếu vẫn muốn tạo, hãy nhập lại mật khẩu rồi bấm "Vẫn tạo bản nháp trùng tên".'),
  WEAK_OR_BLOCKED_PASSWORD: t('Vui lòng chọn mật khẩu đáp ứng yêu cầu bảo mật.'),
  ACCOUNT_PENDING_VERIFICATION: t('Vui lòng xác minh email trước khi đăng nhập.'),
  ACCOUNT_SUSPENDED: t('Tài khoản này hiện đang bị tạm khóa và không thể truy cập LearnLoop.'),
  RATE_LIMIT_EXCEEDED: t('Bạn đã thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.'),
  CONCURRENT_REFRESH_RETRY: t('Một tab khác đang làm mới phiên đăng nhập. Vui lòng đợi giây lát rồi thử lại.'),
  STEP_UP_REQUIRED: t('Xác nhận mật khẩu chưa chính xác. Vui lòng kiểm tra mật khẩu hiện tại.'),
  LAST_ADMIN_PROTECTED: t('Không thể đóng tài khoản vì đây là quản trị viên hoạt động cuối cùng.'),
  LAST_ORG_ADMIN_PROTECTED: t('Cần chỉ định thêm một Quản trị viên tổ chức khác đang hoạt động trước khi tạm khóa hoặc thu hồi tài khoản này.'),
  LAST_PLATFORM_ADMIN_PROTECTED: t('Cần ít nhất một Quản trị viên nền tảng khác đang hoạt động trước khi thực hiện thao tác này.'),
  DUPLICATE_MEMBERSHIP: t('Người dùng này đã có đúng các vai trò được chọn trong tổ chức.'),
  ORG_ADMIN_REQUIRED: t('Cần chỉ định ít nhất một Quản trị viên tổ chức đã xác minh và đang hoạt động trước khi duyệt tổ chức.'),
  SUPPRESSED_COHORT_CANNOT_LINK: t('Không thể liên kết đề xuất với bản tổng hợp đã bị ẩn hoặc chưa đủ người đóng góp.'),
  INVALID_STATE_TRANSITION: t('Không thể chuyển sang trạng thái này từ trạng thái hiện tại.'),
  SELF_ELEVATION_FORBIDDEN: t('Bạn không thể tự thay đổi quyền nền tảng của chính mình.'),
  RECUSAL_REQUIRED: t('Bạn có liên quan đến việc này nên một người khác phải quyết định.'),
  SOURCE_SECOND_ADMIN_REQUIRED: t('Một Quản trị nền tảng khác phải kích hoạt nguồn do bạn tạo hoặc sửa gần nhất.'),
  WATCHLIST_ITEM_EXISTS: t('Mục này đã có trong danh sách theo dõi.'),
  DUPLICATE_WATCHLIST_NAME: t('Bạn đã có một danh sách theo dõi trùng tên này. Hãy đặt tên khác.'),
  APPROVAL_REQUIRED: t('Cấp quyền nền tảng cần hai phê duyệt. Hãy gửi đề nghị ở mục "Quyền nền tảng".'),
  QUORUM_UNAVAILABLE: t('Không đủ người duyệt độc lập để quyết định việc này.'),
  OPERATOR_APPROVAL_REQUIRED: t('Đề nghị này phải do người vận hành máy chủ duyệt.'),
  REPORT_ALREADY_CLAIMED: t('Người kiểm duyệt khác đã nhận báo cáo này. Muốn xử lý thì bấm "Nhận thay".'),
  CLOSURE_ALREADY_REQUESTED: t('Đã có một đề nghị đóng tài khoản này đang chờ xác nhận.'),
  REQUESTER_NOT_ADMIN: t('Người gửi đề nghị không còn là Quản trị viên nền tảng nên không duyệt được. Hãy từ chối rồi gửi đề nghị mới.'),
  PASSWORD_UNCHANGED: t('Mật khẩu mới phải khác mật khẩu đang dùng.'),
  ALREADY_DECIDED: t('Bạn đã ghi quyết định cho mục này rồi.'),
  PLATFORM_ROLE_MUST_BE_REVOKED: t('Hãy thu hồi hoặc từ nhiệm vai trò Quản trị viên nền tảng trước khi đóng tài khoản.'),
  TWO_REVIEWS_REQUIRED: t('Đề xuất này không rõ người viết nên cần hai người rà soát độc lập trước khi duyệt.'),
  QUERY_BUDGET_EXCEEDED: t('Bạn đã xem quá nhiều biến thể báo cáo trong thời gian gần đây. Hãy thử lại sau.'),
  PLATFORM_ROLE_CONFLICT: t('Tài khoản này đang giữ một vai trò không đi cùng được. Hãy kết thúc vai trò đó trước.'),
  ROLE_REPLACEMENT_REQUIRED: t('Người này đang giữ vai trò khác trong tổ chức. Hãy xác nhận thay thế.'),
  STATE_CONFLICT: t('Dữ liệu vừa thay đổi hoặc đã được xử lý. Hãy tải lại rồi thử lại.'),
  REPORT_NOT_SHARED: t('Tổ chức chưa chia sẻ nội dung này với bạn. Hãy liên hệ Quản trị viên tổ chức.'),
  PRIVACY_DIFFERENCING_BLOCKED: t('Báo cáo này bị chặn vì khi so với báo cáo bạn vừa xem có thể suy ra thông tin của một nhóm rất ít người. Hãy chọn kỳ khác.'),
  SELF_VERIFY_FORBIDDEN: t('Bạn không thể tự duyệt minh chứng do chính mình gửi.'),
  PLATFORM_ROLE_ALREADY_ACTIVE: t('Người dùng này đã có vai trò nền tảng đó.'),
  PLATFORM_ROLE_NOT_ACTIVE: t('Người dùng này hiện không có vai trò nền tảng đó.'),
  SELF_ASSIGNMENT_FORBIDDEN: t('Bạn không thể tự cấp vai trò này cho chính mình.'),
  DUPLICATE_ORG_ADMIN: t('Người dùng này đã là Quản trị viên tổ chức đang hoạt động.'),
  DUPLICATE_RESOURCE: t('Bản ghi này đã tồn tại.'),
  ORG_SUSPENDED: t('Tổ chức này đang tạm khóa. Hãy chuyển về Không gian cá nhân để tiếp tục.'),
  MEMBERSHIP_REVOKED: t('Quyền thành viên của bạn tại tổ chức này không còn hiệu lực.'),
  ROLE_CONTEXT_STALE: t('Vai trò hoặc không gian làm việc của bạn vừa thay đổi. Vui lòng tải lại trang.'),
  FORBIDDEN: t('Vai trò hiện tại của bạn không được làm việc này.'),
  UNAUTHORIZED: t('Vui lòng đăng nhập để tiếp tục.'),
  RESOURCE_NOT_FOUND: t('Nội dung không tồn tại hoặc hiện không khả dụng.'),
  PRIVATE_JOURNAL_FORBIDDEN: t('Bạn không có quyền xem nhật ký này hoặc quyền chia sẻ không còn hiệu lực.'),
  CONSENT_REVOKED: t('Người học đã thu hồi quyền chia sẻ đối với nội dung này.'),
  CSRF_HEADER_MISSING: t('Thiếu thông tin bảo vệ yêu cầu. Vui lòng tải lại trang rồi thử lại.'),
  CSRF_ORIGIN_MISMATCH: t('Nguồn gửi yêu cầu không hợp lệ cho thao tác này.'),
  CSV_FILE_TOO_LARGE: t('Tệp CSV lớn hơn 5 MB. Hãy tách thành nhiều tệp nhỏ hơn.'),
  CSV_ROW_LIMIT_EXCEEDED: t('Tệp CSV vượt quá giới hạn 5.000 dòng dữ liệu.'),
  CSV_MAPPING_INVALID: t('Vui lòng kiểm tra tiêu đề cột CSV và đảm bảo mỗi cột ánh xạ tới một trường duy nhất.'),
  DATA_SOURCE_NOT_IMPORTABLE: t('Chỉ nguồn dữ liệu thị trường đã xác minh và đang hoạt động mới có thể nhập CSV.'),
  IDEMPOTENCY_CONFLICT: t('Khóa lô nhập này đã được gắn với một tệp hoặc yêu cầu khác. Hãy tạo lô nhập mới.'),
  BATCH_NOT_CONFIRMABLE: t('Lô nhập này chưa sẵn sàng để xác nhận.'),
  BATCH_NOT_CANCELLABLE: t('Không thể hủy lô nhập ở trạng thái hiện tại.'),
  BATCH_ALREADY_COMMITTED: t('Không thể hủy lô nhập đã hoàn tất ghi dữ liệu.'),
  BATCH_STATE_CHANGED: t('Trạng thái lô nhập đã thay đổi trước khi thao tác hoàn tất. Vui lòng tải lại.'),
  BATCH_NOT_PREVIEWABLE: t('Lô nhập này đã được tạo bản xem trước.'),
  INVALID_MULTIPART_SYNTAX: t('Yêu cầu tải tệp CSV không hợp lệ. Vui lòng chọn lại tệp và thử lại.'),
  PAYLOAD_TOO_LARGE: t('Kích thước yêu cầu vượt quá giới hạn cho phép.'),
  TAXONOMY_CONFLICT: t('Mục này đã tồn tại trong danh mục hoặc danh sách theo dõi.'),
  TAXONOMY_PROPOSAL_ALREADY_REVIEWED: t('Đề xuất này đã được duyệt trước đó.'),
  TAXONOMY_PROPOSAL_PENDING: t('Đã có một đề xuất đang chờ cho đúng mục này. Hãy xem trong danh sách đang chờ.'),
  TAXONOMY_TERM_EXISTS: t('Mục này đã có trong danh mục.'),
  TAXONOMY_CODE_REQUIRED: t('Không tạo được mã từ tên này. Hãy nhập mã bằng chữ thường không dấu.'),
  SERVICE_UNAVAILABLE: t('Dịch vụ tạm thời không khả dụng. Vui lòng thử lại sau.'),
  ACTIVE_SOURCE_MUST_BE_HIDDEN: t('Nguồn đang hoạt động. Hãy ẩn nguồn trước khi sửa thông tin.'),
  APPROVAL_REF_ALREADY_USED: t('Mã phê duyệt này đã được sử dụng và không thể dùng lại.'),
  APPROVAL_REF_CONTEXT_MISMATCH: t('Mã phê duyệt này không khớp với trường hợp hoặc người thực hiện.'),
  APPROVAL_REF_INVALID_OR_EXPIRED: t('Mã phê duyệt này không hợp lệ hoặc đã hết hạn.'),
  APPROVAL_STORE_NOT_CONFIGURED: t('Chưa truy xuất được danh tính vì hệ thống chưa bật nơi kiểm tra mã phê duyệt. Hãy báo người vận hành máy chủ.'),
  CHARACTER_LIMIT_EXCEEDED: t('Nội dung quá ngắn hoặc quá dài. Vui lòng chỉnh lại độ dài.'),
  COHORT_MERGE_FORBIDDEN: t('Không gộp được các nhóm này vì chúng không cùng mã nhóm so sánh.'),
  COMMENT_DEPTH_EXCEEDED: t('Không trả lời sâu thêm được nữa. Hãy viết một bình luận mới.'),
  CSRF_ORIGIN_MISSING: t('Trình duyệt không gửi đủ thông tin bảo vệ yêu cầu. Vui lòng tải lại trang rồi thử lại.'),
  CSRF_ORIGIN_NULL: t('Trình duyệt không gửi đủ thông tin bảo vệ yêu cầu. Vui lòng tải lại trang rồi thử lại.'),
  CUSTOM_DATE_RANGE_FORBIDDEN: t('Không chọn được khoảng ngày tự do. Hãy chọn một tháng, quý hoặc tuần.'),
  DB_LOCK_TIMEOUT: t('Hệ thống đang bận. Vui lòng thử lại sau giây lát.'),
  TRANSIENT_DB_DEADLOCK: t('Hệ thống đang bận. Vui lòng thử lại sau giây lát.'),
  DUPLICATE_OPEN_REPORT: t('Bạn đã báo cáo nội dung này rồi. Báo cáo đang chờ xử lý.'),
  INTERNAL_ERROR: t('Hệ thống gặp lỗi nên chưa làm được việc này. Vui lòng thử lại sau.'),
  INVALID_CONTENT_TYPE: t('Yêu cầu gửi lên không đúng định dạng. Vui lòng tải lại trang rồi thử lại.'),
  INVALID_JSON_SYNTAX: t('Yêu cầu gửi lên không đúng định dạng. Vui lòng tải lại trang rồi thử lại.'),
  INVALID_REQUEST_URI: t('Địa chỉ yêu cầu không hợp lệ. Vui lòng tải lại trang.'),
  INVALID_MARKET_SOURCE_TRANSITION: t('Nguồn dữ liệu không chuyển được sang trạng thái này. Hãy tải lại trang để xem trạng thái mới nhất.'),
  INVALID_PERIOD_BUCKET: t('Kỳ báo cáo chưa đúng. Ví dụ đúng: 2026-05, 2026-Q2 hoặc 2026-W20.'),
  INVALID_REACTION_TYPE: t('Cảm xúc này không được hỗ trợ.'),
  INVALID_REPORT_CODE: t('Loại báo cáo này không được hỗ trợ.'),
  LAST_GROUP_OWNER_PROTECTED: t('Bạn là chủ nhóm nên chưa rời được. Hãy mời một thành viên làm chủ nhóm và chờ người đó đồng ý, hoặc lưu trữ nhóm.'),
  MARKET_SOURCE_TERMINAL: t('Nguồn dữ liệu đã lưu trữ hoặc bị từ chối nên không thay đổi được nữa.'),
  PERIOD_BUCKET_NOT_FINALIZED: t('Kỳ này chưa kết thúc nên chưa có báo cáo. Hãy chọn một kỳ đã qua.'),
  PRIVATE_DATA_FORBIDDEN: t('Yêu cầu có chứa thông tin riêng tư nên bị từ chối.'),
  SOURCE_REJECTION_REQUIRES_LEGAL_FINDING: t('Chỉ từ chối được nguồn khi tiêu chí điều khoản và pháp lý được đánh dấu Không đạt.'),
  SOURCE_VETTING_INCOMPLETE: t('Hãy chấm đủ 9 tiêu chí và mọi tiêu chí đều phải Đạt thì mới kích hoạt được nguồn.'),
  ROUTE_NOT_FOUND: t('Nội dung không tồn tại hoặc hiện không khả dụng.'),
  TOKEN_VERSION_STALE: t('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'),
  NETWORK_ERROR: t('Không thể kết nối đến LearnLoop. Vui lòng kiểm tra mạng và thử lại.'),
});

const VALIDATION_MESSAGES_VI = Object.freeze({
  'Name is required.': t('Vui lòng nhập họ và tên.'),
  'Name must be 120 characters or fewer.': t('Họ và tên tối đa 120 ký tự.'),
  'Email is required.': t('Vui lòng nhập địa chỉ email.'),
  'Email must be 255 characters or fewer.': t('Email tối đa 255 ký tự.'),
  'Enter a valid email address.': t('Vui lòng nhập địa chỉ email hợp lệ.'),
  'Password is required.': t('Vui lòng nhập mật khẩu.'),
  'New password is required.': t('Vui lòng nhập mật khẩu mới.'),
  'Enter your current password.': t('Vui lòng nhập mật khẩu hiện tại.'),
  'The new password must be different from the current one.': t('Mật khẩu mới phải khác mật khẩu đang dùng.'),
  'Confirm your password.': t('Vui lòng xác nhận mật khẩu.'),
  'Confirm your new password.': t('Vui lòng xác nhận mật khẩu mới.'),
  'Password cannot contain control characters.': t('Mật khẩu không được chứa ký tự điều khiển.'),
  'Password must be 128 Unicode characters or fewer.': t('Mật khẩu tối đa 128 ký tự Unicode.'),
  'Use 15 to 128 Unicode characters and do not use a whitespace-only password.': t('Dùng từ 15 đến 128 ký tự Unicode và không chỉ gồm khoảng trắng.'),
  'The passwords do not match.': t('Hai mật khẩu chưa khớp nhau.'),
  'The new passwords do not match.': t('Hai mật khẩu mới chưa khớp nhau.'),
  'Please complete all required fields.': t('Vui lòng điền đầy đủ các trường bắt buộc.'),
  'Please correct the highlighted fields.': t('Vui lòng kiểm tra và sửa các trường được đánh dấu.'),
});

// Reasons the server gives for a refused change; anything else gets the general conflict sentence.
const CONFLICT_MESSAGES_VI = Object.freeze({
  'This skill is already in your profile': t('Kỹ năng này đã có trong hồ sơ của bạn.'),
  'This skill has evidence; archive it instead of deleting it': t('Kỹ năng này đã có minh chứng nên không xóa được. Hãy lưu trữ kỹ năng.'),
  'This skill is in your archived skills; restore it instead': t('Kỹ năng này đang nằm trong mục đã lưu trữ. Hãy khôi phục nó.'),
  'Restore this archived skill before changing it': t('Hãy khôi phục kỹ năng đã lưu trữ trước khi thay đổi.'),
  'The learner changed the skill level; reload before deciding': t('Người học vừa đổi mức kỹ năng. Hãy tải lại rồi duyệt.'),
  'This skill has self-assessment history; archive it instead of deleting it': t('Kỹ năng này đã có lịch sử tự đánh giá nên không xóa được. Hãy lưu trữ kỹ năng.'),
  'This skill is referenced by existing records and cannot be deleted': t('Kỹ năng này đang được dữ liệu khác sử dụng nên không xóa được.'),
  'Reviewed evidence cannot be deleted; archive it to keep its review history': t('Minh chứng đã được đánh giá nên không xóa được. Hãy lưu trữ để vẫn giữ lịch sử đánh giá.'),
  'Only unreviewed or needs-revision evidence can be edited': t('Chỉ sửa được minh chứng chưa đánh giá hoặc đang được yêu cầu chỉnh sửa.'),
  'This evidence is already shared with the organization': t('Minh chứng này đã được chia sẻ với tổ chức.'),
  'This evidence cannot be resubmitted for review': t('Không gửi lại được minh chứng này để đánh giá.'),
  'A roadmap uses this goal; detach or delete the roadmap, or set the goal to archived': t('Có lộ trình đang dùng mục tiêu này. Hãy gỡ hoặc xóa lộ trình, hoặc chuyển mục tiêu sang Lưu trữ.'),
  'This career goal is referenced by existing roadmaps and cannot be deleted': t('Mục tiêu đang được lộ trình sử dụng nên không xóa được.'),
  'An active consent already exists for this journal and recipient': t('Nhật ký này đã được chia sẻ cho người nhận đó.'),
  'Evidence is not awaiting review': t('Minh chứng này không còn chờ duyệt. Hãy tải lại danh sách.'),
  'This roadmap has reached its item limit': t('Lộ trình đã đủ số mục tối đa. Hãy xóa bớt trước khi thêm.'),
  'The roadmap changed; reload items before reordering': t('Lộ trình đã thay đổi. Hãy tải lại rồi sắp xếp.'),
});

// Names of the request fields a person typed into, so a refusal can say which one to look at.
const FIELD_LABELS_VI = Object.freeze({
  name: t('Tên'), displayName: t('Họ và tên'), title: t('Tiêu đề'), body: t('Nội dung'), reason: t('Lý do'), email: t('Email'),
  code: t('Mã'), description: t('Mô tả'), notes: t('Ghi chú'), progressNote: t('Ghi chú'), topic: t('Chủ đề'), bio: t('Giới thiệu'),
  headline: t('Dòng giới thiệu ngắn'), evidenceUrl: t('Liên kết minh chứng'), evidenceReferenceUrl: t('Liên kết minh chứng'), referenceUrl: t('Liên kết tham chiếu'),
  startDate: t('Ngày bắt đầu'), endDate: t('Ngày kết thúc'), dateFrom: t('Từ ngày'), dateTo: t('Đến ngày'), from: t('Từ ngày'), to: t('Đến ngày'),
  completedOn: t('Ngày hoàn thành'), proposedTerm: t('Tên đề xuất'), outcome: t('Kết quả'),
});

/** The sentence for a refused entry: it names the fields when the server says which ones they are. */
function invalidEntry(details) {
  const labels = [...new Set((Array.isArray(details) ? details : [])
    .map((item) => String(item?.field ?? '').split('.').at(-1))
    .filter((field) => Object.hasOwn(FIELD_LABELS_VI, field))
    .map((field) => FIELD_LABELS_VI[field]))];
  return labels.length ? t('Thông tin chưa hợp lệ. Hãy kiểm tra: {fields}.', { fields: labels.join(', ') }) : null;
}

const DEFAULT_FALLBACK_VI = t('Đã xảy ra lỗi. Vui lòng thử lại.');

/** Some refusals are about something the person can go and fix, so the server names it. */
function namedReason(code, details) {
  const named = (Array.isArray(details) ? details : []).filter((item) => item.message && ['organization', 'communityOwnerSuccessors'].includes(item.field));
  if (named.length === 0) return null;
  const names = [...new Set(named.map((item) => item.message))].join(', ');
  if (code === 'LAST_ADMIN_PROTECTED') return t('Bạn là Quản trị tổ chức duy nhất của: {names}. Hãy nhờ Quản trị viên nền tảng phân công thêm một người trước khi đóng tài khoản.', { names });
  if (code === 'LAST_ORG_ADMIN_PROTECTED') return t('Đây là Quản trị tổ chức duy nhất của: {names}. Hãy phân công thêm một người ở trang Tổ chức trước.', { names });
  if (code !== 'GROUP_OWNER_SUCCESSOR_REQUIRED') return null;
  return named[0].issue === 'TRANSFER_GROUP_FIRST'
    ? t('Bạn đang là chủ duy nhất của nhóm: {names}. Hãy mời người khác làm chủ nhóm và chờ họ đồng ý trước khi đóng tài khoản.', { names })
    : t('Hãy chọn chủ mới cho nhóm: {names}.', { names });
}

/**
 * Localize an API error object, code, or explicit message into natural Vietnamese.
 * Never discloses existence of protected private resources.
 */
export function localizeCanonicalError(error, explicitMessage) {
  if (typeof explicitMessage === 'string' && explicitMessage.length > 0) {
    return VALIDATION_MESSAGES_VI[explicitMessage] || ERROR_MESSAGES_VI[explicitMessage] || explicitMessage;
  }
  if (error == null) return null;
  if (typeof error === 'string') {
    return VALIDATION_MESSAGES_VI[error] || ERROR_MESSAGES_VI[error] || error;
  }
  const code = error?.response?.data?.error?.code;
  if (code === 'CONFLICT') {
    const reason = error.response.data.error.message;
    return Object.hasOwn(CONFLICT_MESSAGES_VI, reason) ? CONFLICT_MESSAGES_VI[reason] : t('Thao tác xung đột với dữ liệu hiện có. Vui lòng tải lại trang và kiểm tra.');
  }
  const named = namedReason(code, error?.response?.data?.error?.details)
    ?? (code === 'VALIDATION_ERROR' ? invalidEntry(error.response.data.error.details) : null);
  if (named) return named;
  if (code && Object.hasOwn(ERROR_MESSAGES_VI, code)) {
    return ERROR_MESSAGES_VI[code];
  }
  if (!error?.response) {
    return ERROR_MESSAGES_VI.NETWORK_ERROR;
  }
  const status = error.response.status;
  if (status === 401) return ERROR_MESSAGES_VI.UNAUTHORIZED;
  if (status === 403) return ERROR_MESSAGES_VI.FORBIDDEN;
  if (status === 404) return ERROR_MESSAGES_VI.RESOURCE_NOT_FOUND;
  if (status === 429) return ERROR_MESSAGES_VI.RATE_LIMIT_EXCEEDED;
  if (status === 503) return ERROR_MESSAGES_VI.SERVICE_UNAVAILABLE;
  return DEFAULT_FALLBACK_VI;
}

/**
 * Translate validation messages produced by form-validation.js at UI display time
 * without breaking existing unit-test contracts.
 */
export function localizeValidationMessage(message) {
  if (!message) return message;
  return VALIDATION_MESSAGES_VI[message] || message;
}

export const ORG_ROLE_LABELS_VI = Object.freeze({
  learner: t('Người học'),
  instructor: t('Giảng viên'),
  mentor: t('Cố vấn (Mentor)'),
  employer: t('Nhà tuyển dụng / Đại diện tổ chức'),
  org_admin: t('Quản trị tổ chức'),
});

// Stored as a code; the database column holds ASCII only.
export const CONSENT_PURPOSE_LABELS_VI = Object.freeze({
  mentoring: t('Xin góp ý từ người hướng dẫn'),
  progress_review: t('Rà soát tiến độ học tập'),
  career_advice: t('Tư vấn định hướng nghề nghiệp'),
});

export const PLATFORM_ROLE_LABELS_VI = Object.freeze({
  platform_moderator: t('Kiểm duyệt viên nền tảng'),
  platform_admin: t('Quản trị viên nền tảng'),
});

export const GEOGRAPHY_LABELS_VI = Object.freeze({
  vn_onsite_hybrid: t('Việt Nam (tại chỗ / hybrid)'),
  vn_eligible_remote: t('Từ xa (chấp nhận Việt Nam)'),
  international_labeled: t('Quốc tế'),
  all_v1_separated: t('Nhiều khu vực (thống kê gộp)'),
});
