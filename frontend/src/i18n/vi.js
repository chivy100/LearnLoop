import { t } from './locale.js';

/**
 * Vietnamese-first UI localization layer (LearnLoop V1).
 * Decision: ENGLISH_NOT_RELEASED — Vietnamese is the sole released UI language in V1
 * until full 35-screen bilingual coverage is complete. Zero external i18n packages.
 */

export const LOCALE = 'vi';
export const ENGLISH_RELEASE_STATUS = 'ENGLISH_NOT_RELEASED';

export const GLOSSARY_VI = Object.freeze({
  brand: 'LearnLoop',
  personalWorkspace: t('Không gian cá nhân'),
  orgContext: t('Ngữ cảnh tổ chức'),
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
  action_taken: t('Đã xử lý'),
  not_implemented: t('Chưa triển khai'),
});

export const ERROR_MESSAGES_VI = Object.freeze({
  AUDIENCE_NARROWING_REQUIRES_RECIPIENT: t('Muốn thu hẹp người nhận, bạn cần chọn một người cụ thể.'),
  AUDIENCE_WIDENING_FORBIDDEN: t('Không thể mở rộng phạm vi người nhận của phản hồi đã gửi.'),
  FEATURE_DISABLED: t('Tính năng này đang tắt trong phiên bản hiện tại.'),
  FIELD_TOO_LONG: t('Nội dung quá dài. Vui lòng rút ngắn.'),
  GROUP_OWNER_SUCCESSOR_REQUIRED: t('Bạn đang là chủ một nhóm học tập còn thành viên. Hãy chuyển quyền chủ nhóm hoặc lưu trữ nhóm trước.'),
  INVALID_GROUP_OWNER_SUCCESSOR: t('Người nhận quyền chủ nhóm phải là thành viên đang hoạt động của nhóm.'),
  INVALID_CALENDAR_DATE: t('Ngày không hợp lệ.'),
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
  TAXONOMY_MAPPING_REQUIRED: t('Tệp có vai trò hoặc kỹ năng chưa ánh xạ được. Hãy để trống hai cột này.'),
  INVALID_CREDENTIALS: t('Email hoặc mật khẩu chưa chính xác.'),
  TOKEN_EXPIRED: t('Phiên đăng nhập đã được làm mới. Vui lòng kiểm tra và gửi lại.'),
  TOKEN_INVALID_OR_EXPIRED: t('Liên kết hoặc phiên xác thực không hợp lệ hoặc đã hết hạn.'),
  SESSION_REVOKED: t('Phiên đăng nhập đã bị thu hồi. Vui lòng đăng nhập lại.'),
  TOKEN_REUSE_DETECTED: t('Phát hiện sử dụng lại phiên cũ. Vui lòng đăng nhập lại để bảo vệ tài khoản.'),
  VALIDATION_ERROR: t('Vui lòng kiểm tra lại các trường thông tin được đánh dấu.'),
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
  APPROVAL_REQUIRED: t('Cấp quyền nền tảng cần hai phê duyệt. Hãy gửi đề nghị ở mục "Quyền nền tảng".'),
  QUORUM_UNAVAILABLE: t('Không đủ người duyệt độc lập để quyết định việc này.'),
  OPERATOR_APPROVAL_REQUIRED: t('Đề nghị này phải do người vận hành máy chủ duyệt.'),
  REPORT_ALREADY_CLAIMED: t('Người kiểm duyệt khác đã nhận báo cáo này. Muốn xử lý thì bấm "Nhận thay".'),
  ALREADY_DECIDED: t('Bạn đã ghi quyết định cho mục này rồi.'),
  SECURITY_INCIDENT_REQUIRED: t('Cần mã sự cố bảo mật để khóa tài khoản Quản trị viên nền tảng.'),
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
  ORG_SUSPENDED: t('Tổ chức này đang tạm ngừng hoạt động. Hãy chuyển về Không gian cá nhân để tiếp tục.'),
  MEMBERSHIP_REVOKED: t('Quyền thành viên của bạn tại tổ chức này không còn hiệu lực.'),
  ROLE_CONTEXT_STALE: t('Vai trò hoặc ngữ cảnh làm việc đã thay đổi. Vui lòng tải lại.'),
  FORBIDDEN: t('Bạn không có quyền thực hiện thao tác này trong ngữ cảnh hiện tại.'),
  UNAUTHORIZED: t('Vui lòng đăng nhập để tiếp tục.'),
  RESOURCE_NOT_FOUND: t('Nội dung không tồn tại hoặc hiện không khả dụng.'),
  PRIVATE_JOURNAL_FORBIDDEN: t('Bạn không có quyền xem nhật ký này hoặc quyền chia sẻ không còn hiệu lực.'),
  CONSENT_REVOKED: t('Người học đã thu hồi quyền chia sẻ đối với nội dung này.'),
  CSRF_HEADER_MISSING: t('Thiếu thông tin bảo vệ yêu cầu. Vui lòng tải lại trang rồi thử lại.'),
  CSRF_ORIGIN_MISMATCH: t('Nguồn gửi yêu cầu không hợp lệ cho thao tác này.'),
  CSV_FILE_TOO_LARGE: t('Tệp CSV vượt quá giới hạn 5.000.000 byte.'),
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
  SERVICE_UNAVAILABLE: t('Dịch vụ tạm thời không khả dụng. Vui lòng thử lại sau.'),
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
  'Remove or withdraw evidence before deleting this skill': t('Hãy xóa hoặc rút các minh chứng trước khi xóa kỹ năng này.'),
  'Skills with Skill Check attempt history cannot be deleted': t('Không xóa được kỹ năng đã có lịch sử tự đánh giá.'),
  'This skill is referenced by existing records and cannot be deleted': t('Kỹ năng này đang được dữ liệu khác sử dụng nên không xóa được.'),
  'Reviewed evidence cannot be deleted; review history must be preserved': t('Không xóa được minh chứng đã được đánh giá vì phải giữ lịch sử đánh giá.'),
  'Only unreviewed or needs-revision evidence can be edited': t('Chỉ sửa được minh chứng chưa đánh giá hoặc đang được yêu cầu chỉnh sửa.'),
  'This evidence is already shared with the organization': t('Minh chứng này đã được chia sẻ với tổ chức.'),
  'This evidence cannot be resubmitted for review': t('Không gửi lại được minh chứng này để đánh giá.'),
  'Delete or detach roadmaps referencing this career goal before deleting it': t('Hãy xóa hoặc gỡ lộ trình đang dùng mục tiêu này trước khi xóa.'),
  'This career goal is referenced by existing roadmaps and cannot be deleted': t('Mục tiêu đang được lộ trình sử dụng nên không xóa được.'),
  'An active consent already exists for this journal and recipient': t('Nhật ký này đã được chia sẻ cho người nhận đó.'),
  'The roadmap changed; reload items before reordering': t('Lộ trình đã thay đổi. Hãy tải lại rồi sắp xếp.'),
});

const DEFAULT_FALLBACK_VI = t('Đã xảy ra lỗi. Vui lòng thử lại.');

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
