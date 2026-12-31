import { AppError } from '../../shared/errors/app-error.js';

export const ONBOARDING_PROGRAM_KEY = 'learnloop-core';
export const ONBOARDING_PROGRAM_VERSION = '2.0';
export const ONBOARDING_MAJOR_VERSION = 2;

const STANDARD_ROLES = Object.freeze([
  'learner',
  'instructor',
  'mentor',
  'employer',
  'org_admin',
  'platform_admin',
  'platform_moderator',
]);

const ALL_ROLES = Object.freeze([...STANDARD_ROLES, 'group_moderator']);
const ORG_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);

const RAW_CATALOG = Object.freeze([
  // ── Lời chào mừng (chỉ dành cho context mới đủ điều kiện) ──────────────
  {
    key: 'welcome.workspace',
    kind: 'welcome',
    section: 'welcome',
    sectionLabel: 'Giới thiệu LearnLoop',
    title: 'Chào mừng bạn đến với LearnLoop!',
    description:
      'Chúng tôi sẽ cùng bạn khám phá các khu vực và chức năng phù hợp với vai trò của bạn. Sau phần giới thiệu, bạn sẽ biết cách sử dụng LearnLoop trong những hoạt động hằng ngày.',
    actionGuide: Object.freeze([
      'Hướng dẫn được thiết kế theo đúng không gian và vai trò hiện tại.',
      'Bạn có thể tạm dừng và tiếp tục vào lần sau.',
      'Bạn luôn có thể xem lại trong Trung tâm hướng dẫn.',
    ]),
    roles: ALL_ROLES,
    capability: 'workspace',
    anchor: 'app.home',
    routePath: '/app',
  },

  // ── Phần 1: Giới thiệu mở đầu ───────────────────────────────────────────
  {
    key: 'tour.intro',
    kind: 'tour',
    section: 'welcome',
    sectionLabel: 'Giới thiệu LearnLoop',
    title: 'Làm quen với không gian làm việc của bạn',
    description:
      'LearnLoop kết nối thông tin thị trường việc làm IT, hồ sơ kỹ năng có minh chứng, hỗ trợ học tập và cộng đồng trao đổi. Mỗi bước tiếp theo sẽ chỉ rõ khu vực nào dùng cho việc gì và cách sử dụng thực tế.',
    actionGuide: Object.freeze([
      'Bạn luôn có thể nhấn Tạm dừng để quay lại bất cứ lúc nào.',
      'Chỉ các khu vực phù hợp với vai trò và không gian làm việc hiện tại mới xuất hiện.',
    ]),
    roles: STANDARD_ROLES,
    capability: 'workspace',
    anchor: 'app.home',
    routePath: '/app',
  },

  // ── Phần 2: Tổng quan & Điều hướng ──────────────────────────────────────
  {
    key: 'tour.home',
    kind: 'tour',
    section: 'navigation',
    sectionLabel: 'Tổng quan và điều hướng',
    title: 'Trang tổng quan theo vai trò',
    description:
      'Đây là nơi bắt đầu mỗi ngày. Các thẻ số liệu, tác vụ ưu tiên và lối tắt tự động điều chỉnh theo vai trò và không gian đang chọn, lấy trực tiếp từ dữ liệu hệ thống.',
    actionGuide: Object.freeze([
      'Theo dõi các trạng thái đang tải, dữ liệu trống hoặc cảnh báo kết nối kèm nút thử lại.',
      'Chọn nhanh tác vụ chính từ các nút hành động trên đầu trang.',
    ]),
    roles: STANDARD_ROLES,
    capability: 'workspace',
    anchor: 'app.home',
    routePath: '/app',
  },
  {
    key: 'tour.context_switcher',
    kind: 'tour',
    section: 'navigation',
    sectionLabel: 'Tổng quan và điều hướng',
    title: 'Chuyển đổi giữa cá nhân và tổ chức',
    description:
      'Dùng ô chuyển đổi trên thanh trên cùng để chuyển giữa Không gian cá nhân và các tổ chức đã được duyệt. Quyền hạn, menu và tiến độ hướng dẫn của từng không gian luôn tách biệt.',
    actionGuide: Object.freeze([
      'Tổ chức đang tạm khóa vẫn có trong danh sách nhưng chưa vào được cho tới khi mở lại. Không gian cá nhân vẫn dùng bình thường.',
    ]),
    roles: STANDARD_ROLES,
    capability: 'workspace',
    anchor: 'app.context_switcher',
    routePath: '/app',
  },
  {
    key: 'tour.help_center',
    kind: 'tour',
    section: 'navigation',
    sectionLabel: 'Tổng quan và điều hướng',
    title: 'Trung tâm hướng dẫn',
    description:
      'Nhấn mục Hướng dẫn bất cứ lúc nào để tra cứu cách sử dụng từng tính năng theo vai trò hoặc xem lại hướng dẫn tương tác mà không ảnh hưởng tới tiến độ đã hoàn thành.',
    actionGuide: Object.freeze([
      'Hỗ trợ tìm kiếm theo từ khóa và lọc theo vai trò.',
    ]),
    roles: STANDARD_ROLES,
    capability: 'workspace',
    anchor: 'app.help',
    routePath: '/help',
  },
  {
    key: 'tour.account',
    kind: 'tour',
    section: 'navigation',
    sectionLabel: 'Tổng quan và điều hướng',
    title: 'Tài khoản, giao diện và phiên đăng nhập',
    description:
      'Đổi chế độ hiển thị Sáng, Tối hoặc theo hệ thống; xem thông tin tài khoản, đổi mật khẩu, đăng xuất trên mọi thiết bị hoặc tự đóng tài khoản khi cần (luôn có bước xác nhận và nhập lại mật khẩu).',
    actionGuide: Object.freeze([
      'Mật khẩu hợp lệ cần từ 15 đến 128 ký tự.',
    ]),
    roles: STANDARD_ROLES,
    capability: 'account_settings',
    anchor: 'app.account',
    routePath: '/settings/account',
  },

  // ── Phần 3: Các phân hệ theo vai trò ────────────────────────────────────
  {
    key: 'tour.learner_market_jobs',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Khám phá việc làm IT',
    description:
      'Tìm kiếm tin tuyển dụng IT đã kiểm duyệt nguồn với bộ lọc theo lĩnh vực, cấp bậc, khu vực, loại nguồn và độ mới. Mở chi tiết để xem kỹ năng yêu cầu.',
    actionGuide: Object.freeze([
      'Kiểm tra nhãn nguồn: Dữ liệu thực tế, Dữ liệu nhập từ tệp hoặc Dữ liệu minh họa.',
      'Lưu ý: số tin tuyển dụng không đồng nghĩa với tổng số việc làm hay cam kết tuyển dụng.',
    ]),
    roles: ['learner'],
    capability: 'market_insights',
    anchor: 'market.jobs',
    routePath: '/market/jobs',
  },
  {
    key: 'tour.learner_watchlists',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Danh sách theo dõi cá nhân',
    description:
      'Lưu lại các vị trí việc làm, vai trò nghề nghiệp hoặc kỹ năng bạn quan tâm để theo dõi tập trung ở một nơi.',
    actionGuide: Object.freeze([
      'Tạo nhiều danh sách theo mục tiêu học tập và thêm hoặc gỡ mục bất kỳ lúc nào.',
    ]),
    roles: ['learner'],
    capability: 'market_insights',
    anchor: 'market.watchlists',
    routePath: '/market/watchlists',
  },
  {
    key: 'tour.learner_market_reports',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Báo cáo thị trường và từ điển kỹ năng',
    description:
      'Xem biểu đồ các kỹ năng nổi bật theo vai trò và kỳ báo cáo kèm nguồn đóng góp minh bạch. Dùng Từ điển kỹ năng để tra cứu tên vai trò và kỹ năng chuẩn trước khi đặt mục tiêu.',
    actionGuide: Object.freeze([
      'Phần diễn giải báo cáo luôn được gắn nhãn rõ ràng theo nguồn dữ liệu và cách tạo nội dung.',
    ]),
    roles: ['learner'],
    capability: 'market_insights',
    anchor: 'market.aggregate_insights',
    routePath: '/market/reports',
  },
  {
    key: 'tour.learning_growth',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Hồ sơ kỹ năng, mục tiêu, lộ trình và minh chứng',
    description:
      'Quản lý Hồ sơ cá nhân, đặt Mục tiêu nghề nghiệp kèm phân tích Khoảng cách kỹ năng, làm bài Tự đánh giá kỹ năng, theo dõi Lộ trình học theo mốc, ghi Nhật ký riêng tư và nộp Minh chứng URL (GitHub hoặc trang dự án).',
    actionGuide: Object.freeze([
      'Minh chứng và nhật ký mặc định ở chế độ riêng tư cho đến khi bạn chủ động chia sẻ với tổ chức.',
      'Tự đánh giá kỹ năng chỉ mang tính tham khảo, không phải là chứng chỉ hoặc văn bằng chuyên môn.',
    ]),
    roles: ['learner'],
    capability: 'learning_growth',
    anchor: 'growth.career_goals',
    routePath: '/growth/profile',
  },
  {
    key: 'tour.learner_safe_feedback',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Gửi phản hồi an toàn',
    description:
      'Gửi góp ý hoặc khó khăn trong học tập cho tổ chức. Người nhận và người xử lý không thấy danh tính của bạn.',
    actionGuide: Object.freeze([
      'Đọc thông báo quyền riêng tư trước khi gửi: đây không phải ẩn danh tuyệt đối.',
    ]),
    roles: ['learner'],
    capability: 'learning_support',
    anchor: 'support.feedback',
    routePath: '/orgs/:orgId/support/feedback',
  },
  {
    key: 'tour.learner_pulse_support',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Check-in học tập và theo dõi phản hồi',
    description:
      'Ghi nhận mức độ tự tin định kỳ trong mục Check-in học tập. Khi đã gửi phản hồi cho tổ chức, bạn có thể theo dõi tiến trình xử lý tại mục Phản hồi của tôi.',
    actionGuide: Object.freeze([
      'Báo cáo tổng hợp luôn bảo vệ quyền riêng tư khi chưa đủ tối thiểu 10 người đóng góp.',
    ]),
    roles: ['learner'],
    capability: 'learning_support',
    anchor: 'growth.pulses',
    routePath: '/growth/pulses',
  },
  {
    key: 'tour.learner_feedback_cases',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Hồ sơ phản hồi của tôi',
    description:
      'Kiểm tra trạng thái tiếp nhận, phản hồi từ người phụ trách và lịch sử trao đổi của các yêu cầu hỗ trợ bạn đã gửi trong tổ chức.',
    actionGuide: Object.freeze([
      'Chỉ bạn và người phụ trách được phân quyền trong phạm vi hợp lệ mới theo dõi được tiến trình xử lý.',
    ]),
    roles: ['learner'],
    capability: 'learning_support',
    anchor: 'support.my_cases',
    routePath: '/me/feedback-cases',
  },
  {
    key: 'tour.learner_community',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Cộng đồng học tập và nhóm trao đổi',
    description:
      'Khám phá nhóm học tập, đăng bài trao đổi, bình luận 2 cấp và thả cảm xúc (nhấn lần đầu để bật, nhấn lại để tắt). Bạn cũng có thể báo cáo nội dung vi phạm quy ước cộng đồng.',
    actionGuide: Object.freeze([
      'Đồng ý Quy ước cộng đồng trước khi tạo nhóm hoặc đăng bài lần đầu.',
    ]),
    roles: ['learner'],
    capability: 'community',
    anchor: 'app.community',
    routePath: '/community',
  },

  // ── Giảng viên & Cố vấn (tổ chức) ───────────────────────────────────────
  {
    key: 'tour.support_queue',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Hàng đợi hỗ trợ người học',
    description:
      'Tiếp nhận, lọc theo trạng thái, phân loại và phản hồi các hồ sơ học tập trong tổ chức đang chọn mà không để lộ danh tính người gửi ngoài phạm vi được phép.',
    actionGuide: Object.freeze([
      'Mọi thay đổi trạng thái hồ sơ đều được ghi nhận đầy đủ trong lịch sử xử lý.',
    ]),
    roles: ['instructor', 'mentor'],
    capability: 'support_cases',
    anchor: 'support.case_queue',
    routePath: '/orgs/:orgId/support/cases',
  },
  {
    key: 'tour.evidence_review',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Duyệt minh chứng kỹ năng',
    description:
      'Kiểm tra liên kết minh chứng mà người học đã chia sẻ với tổ chức, sau đó phê duyệt hoặc yêu cầu bổ sung kèm nhận xét cụ thể.',
    actionGuide: Object.freeze([
      'Chỉ những minh chứng được chia sẻ đúng phạm vi tổ chức mới hiển thị tại đây.',
      'Nhật ký riêng tư chỉ xem được khi người học chủ động chia sẻ liên kết.',
    ]),
    roles: ['instructor'],
    capability: 'evidence_review',
    anchor: 'organization.evidence_review',
    routePath: '/orgs/:orgId/reviews/evidence',
  },
  {
    key: 'tour.shared_journals',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Nhật ký người học chia sẻ với bạn',
    description:
      'Đọc các nhật ký mà người học đang chủ động cấp quyền cho bạn trong tổ chức này.',
    actionGuide: Object.freeze([
      'Nhật ký chỉ để đọc; người học thu hồi quyền thì mục đó không còn xem được.',
    ]),
    roles: ['instructor', 'mentor'],
    capability: 'support_cases',
    anchor: 'support.shared_journals',
    routePath: '/orgs/:orgId/shared-journals',
  },
  {
    key: 'tour.instructor_education',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Phân tích giáo dục theo nhóm',
    description:
      'Xem báo cáo tổng hợp theo nhóm với cơ chế bảo vệ quyền riêng tư khi chưa đủ 10 người đóng góp.',
    actionGuide: Object.freeze([
      'Các nhãn "Chưa đủ dữ liệu (< 10 người đóng góp)" hoặc "Đã ẩn (bảo vệ quyền riêng tư)" giúp ngăn suy luận danh tính cá nhân.',
    ]),
    roles: ['instructor'],
    capability: 'education_analytics',
    anchor: 'education.analytics',
    routePath: '/orgs/:orgId/education/analytics',
  },
  {
    key: 'tour.instructor_proposals',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Đề xuất cải tiến và Bạn nói – Chúng tôi thực hiện',
    description:
      'Chuyển các tín hiệu lặp lại từ báo cáo tổng hợp và phản hồi thực tế thành đề xuất cải tiến chương trình, sau đó công bố tiến độ ở bảng Bạn nói – Chúng tôi thực hiện.',
    actionGuide: Object.freeze([
      'Tạo đề xuất từ số liệu ở trang Phân tích giáo dục để giữ lại con số gốc.',
    ]),
    roles: ['instructor'],
    capability: 'education_analytics',
    anchor: 'education.proposals',
    routePath: '/orgs/:orgId/education/proposals',
  },
  {
    key: 'tour.mentor_yswd',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Bạn nói – Chúng tôi thực hiện (chỉ đọc)',
    description:
      'Theo dõi các cải tiến chương trình đã được tổ chức công bố để đồng hành cùng người học. Vai trò Cố vấn không truy cập báo cáo phân tích giáo dục chi tiết.',
    actionGuide: Object.freeze([
      'Dùng mục này để giải thích cho người học biết phản hồi của họ đang được cải thiện như thế nào.',
    ]),
    roles: ['mentor'],
    capability: 'education_yswd',
    anchor: 'education.yswd',
    routePath: '/orgs/:orgId/education/you-said-we-did',
  },

  // ── Quản trị viên tổ chức ───────────────────────────────────────────────
  {
    key: 'tour.organization_members',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Quản lý thành viên tổ chức',
    description:
      'Phân công trực tiếp vai trò (Người học, Giảng viên, Cố vấn, Nhà tuyển dụng) cho các tài khoản đã xác minh email trong tổ chức đang hoạt động.',
    actionGuide: Object.freeze([
      'Nhập đúng địa chỉ email đã xác minh để thêm hoặc cập nhật vai trò.',
      'Hệ thống luôn bảo vệ tài khoản quản trị hoạt động cuối cùng.',
    ]),
    roles: ['org_admin'],
    capability: 'organization_members',
    anchor: 'organization.direct_assignment',
    routePath: '/orgs/:orgId/admin/members',
  },
  {
    key: 'tour.org_education_structure',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Cơ cấu đào tạo của tổ chức',
    description:
      'Tạo đơn vị, chương trình và khóa đào tạo, rồi thêm người học, giảng viên và cố vấn vào từng khóa.',
    actionGuide: Object.freeze([
      'Tạo đơn vị trước, sau đó đến chương trình và khóa đào tạo.',
    ]),
    roles: ['org_admin'],
    capability: 'education_analytics',
    anchor: 'education.structure',
    routePath: '/orgs/:orgId/admin/education-structure',
  },
  {
    key: 'tour.org_audit_logs',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Nhật ký kiểm toán tổ chức',
    description:
      'Tra cứu lịch sử phân quyền, thay đổi trạng thái và các thao tác quản trị quan trọng trong tổ chức theo bộ lọc thời gian và loại hành động.',
    actionGuide: Object.freeze([
      'Sử dụng phân trang để rà soát sự kiện cũ khi cần đối soát.',
    ]),
    roles: ['org_admin'],
    capability: 'organization_audit',
    anchor: 'organization.audit_logs',
    routePath: '/orgs/:orgId/admin/audit-logs',
  },
  {
    key: 'tour.org_admin_cases',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Hàng đợi hỗ trợ trong tổ chức',
    description:
      'Giám sát và phối hợp xử lý các hồ sơ hỗ trợ học tập trong tổ chức để bảo đảm phản hồi kịp thời và đúng quy trình riêng tư.',
    actionGuide: Object.freeze([
      'Theo dõi trạng thái tồn đọng mà không làm lộ danh tính người gửi.',
    ]),
    roles: ['org_admin'],
    capability: 'support_cases',
    anchor: 'support.case_queue',
    routePath: '/orgs/:orgId/support/cases',
  },
  {
    key: 'tour.org_admin_analytics',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Phân tích giáo dục tổ chức',
    description:
      'Theo dõi các chỉ số tổng hợp theo nhóm đáp ứng ngưỡng riêng tư tối thiểu 10 người đóng góp để làm căn cứ ra quyết định cải tiến.',
    actionGuide: Object.freeze([
      'Không cố gắng suy luận giá trị cá nhân từ các ô bị ẩn bảo vệ quyền riêng tư.',
    ]),
    roles: ['org_admin'],
    capability: 'education_analytics',
    anchor: 'education.analytics',
    routePath: '/orgs/:orgId/education/analytics',
  },
  {
    key: 'tour.org_education',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Phê duyệt đề xuất cải tiến và Bạn nói – Chúng tôi thực hiện',
    description:
      'Phê duyệt đề xuất cải tiến chương trình và công bố kết quả trên bảng Bạn nói – Chúng tôi thực hiện.',
    actionGuide: Object.freeze([
      'Các thao tác từ chối, tạm hoãn hoặc hoàn tất đều yêu cầu ghi chú lý do rõ ràng.',
    ]),
    roles: ['org_admin'],
    capability: 'education_analytics',
    anchor: 'education.proposals',
    routePath: '/orgs/:orgId/education/proposals',
  },

  // ── Nhà tuyển dụng ──────────────────────────────────────────────────────
  {
    key: 'tour.market_insights',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Báo cáo thị trường và nguồn dữ liệu',
    description:
      'Theo dõi xu hướng kỹ năng cốt lõi theo kỳ và đối chiếu nguồn đóng góp rõ ràng giữa dữ liệu thực tế và dữ liệu minh họa.',
    actionGuide: Object.freeze([
      'Luôn kiểm tra nhãn nguồn và thời gian cập nhật gần nhất trước khi sử dụng số liệu.',
    ]),
    roles: ['employer'],
    capability: 'market_insights',
    anchor: 'market.aggregate_insights',
    routePath: '/market/reports',
  },
  {
    key: 'tour.employer_taxonomy',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Từ điển vai trò và kỹ năng chuẩn',
    description:
      'Tra cứu danh mục vai trò và kỹ năng chuẩn dùng chung trong toàn hệ thống. Nhà tuyển dụng chỉ xem dữ liệu tổng hợp bảo vệ quyền riêng tư, không đọc nhật ký riêng của người học.',
    actionGuide: Object.freeze([
      'Dùng ô tìm kiếm để đối chiếu nhanh các kỹ năng tương đương.',
    ]),
    roles: ['employer'],
    capability: 'market_insights',
    anchor: 'market.taxonomy',
    routePath: '/market/taxonomy',
  },
  {
    key: 'tour.employer_education',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Phân tích tổng hợp và kết quả công bố (chỉ đọc)',
    description:
      'Xem chỉ số tổng hợp của các nhóm lớp tương đồng và những kết quả cải tiến đã công bố, khi Quản trị tổ chức đã chia sẻ cho bạn. Đề xuất nội bộ không hiển thị cho Nhà tuyển dụng.',
    actionGuide: Object.freeze([
      'Mọi dữ liệu hiển thị đều ở chế độ chỉ đọc và tuân thủ ngưỡng bảo vệ quyền riêng tư.',
    ]),
    roles: ['employer'],
    capability: 'education_analytics',
    anchor: 'education.analytics',
    routePath: '/orgs/:orgId/education/analytics',
  },

  // ── Quản trị viên & Điều phối viên nền tảng ────────────────────────────
  {
    key: 'tour.platform_review',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Hàng đợi kiểm duyệt cộng đồng',
    description:
      'Rà soát các báo cáo vi phạm được chuyển cấp, xử lý đúng quy ước cộng đồng và ghi nhận lý do minh bạch mà không làm lộ danh tính người báo cáo.',
    actionGuide: Object.freeze([
      'Lọc theo trạng thái chờ xử lý để ưu tiên các báo cáo mới nhất.',
    ]),
    roles: ['platform_moderator'],
    capability: 'platform_review',
    anchor: 'platform.review',
    routePath: '/platform-admin/moderation',
  },
  {
    key: 'tour.platform_orgs_users',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Quản trị tổ chức',
    description:
      'Duyệt, tạm khóa hoặc mở lại tổ chức. Khi tổ chức bị tạm khóa, thành viên được báo và Không gian cá nhân của họ vẫn dùng bình thường.',
    actionGuide: Object.freeze([
      'Hệ thống luôn bảo vệ tài khoản Quản trị viên tổ chức và nền tảng hoạt động cuối cùng.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_admin',
    anchor: 'platform.orgs',
    routePath: '/platform-admin/orgs',
  },
  {
    key: 'tour.platform_users_audit',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Người dùng và nhật ký kiểm toán nền tảng',
    description:
      'Quản lý trạng thái tài khoản, phân quyền Điều phối viên nền tảng và đối soát lịch sử thay đổi quan trọng trên toàn hệ thống.',
    actionGuide: Object.freeze([
      'Thao tác nhạy cảm luôn yêu cầu nhập lại mật khẩu và lý do rõ ràng.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_admin',
    anchor: 'platform.users',
    routePath: '/platform-admin/users',
  },
  {
    key: 'tour.platform_market_ops',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Thẩm định nguồn dữ liệu thị trường IT',
    description:
      'Thẩm định đủ 9 tiêu chí nguồn gốc trước khi kích hoạt nguồn tuyển dụng mới để bảo đảm độ tin cậy báo cáo.',
    actionGuide: Object.freeze([
      'Luôn tách bạch dữ liệu thực tế với dữ liệu minh họa.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_market_ops',
    anchor: 'platform.market_sources',
    routePath: '/platform-admin/market/sources',
  },
  {
    key: 'tour.platform_market_imports',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Nhập tệp CSV an toàn',
    description:
      'Tải lên tệp CSV dữ liệu tuyển dụng qua quy trình xem trước lỗi, xác nhận có kiểm soát hoặc hủy đợt nhập trước khi dữ liệu xuất hiện.',
    actionGuide: Object.freeze([
      'Chỉ xác nhận khi toàn bộ dòng hợp lệ đã được kiểm tra kỹ.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_market_ops',
    anchor: 'platform.market_imports',
    routePath: '/platform-admin/market/imports',
  },
  {
    key: 'tour.platform_market_taxonomy',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Quản trị từ điển kỹ năng và vai trò',
    description:
      'Rà soát và phê duyệt các đề xuất kỹ năng hoặc vai trò chuẩn dùng chung giữa báo cáo thị trường và mục tiêu học tập.',
    actionGuide: Object.freeze([
      'Tránh tạo trùng lặp tên kỹ năng đã có trong danh mục.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_market_ops',
    anchor: 'platform.market_taxonomy',
    routePath: '/platform-admin/market/taxonomy',
  },
  {
    key: 'tour.platform_exceptional',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Các phân hệ theo vai trò',
    title: 'Truy xuất ngoại lệ có phê duyệt',
    description:
      'Chỉ dùng trong tình huống hỗ trợ đặc biệt khi đã có mã phê duyệt hợp lệ, lý do cụ thể và xác thực lại mật khẩu quản trị. Mọi lượt truy xuất đều được lưu nhật ký kiểm toán.',
    actionGuide: Object.freeze([
      'Không chia sẻ mã phê duyệt hay thông tin nội bộ ra bên ngoài.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_exceptional',
    anchor: 'platform.support_audit',
    routePath: '/platform-admin/support-audit',
  },

  // ── Điều phối viên nhóm cộng đồng (contextual) ─────────────────────────
  {
    key: 'tour.group_moderator_intro',
    kind: 'tour',
    section: 'welcome',
    sectionLabel: 'Giới thiệu điều phối nhóm',
    title: 'Bạn đang điều phối nhóm học tập này',
    description:
      'Vai trò Điều phối viên nhóm chỉ áp dụng trong phạm vi nhóm được giao phụ trách. Bạn không có quyền kiểm duyệt toàn nền tảng hoặc quản lý tổ chức.',
    actionGuide: Object.freeze([
      'Tiến độ hướng dẫn của từng nhóm được lưu độc lập với các nhóm khác.',
    ]),
    roles: ['group_moderator'],
    capability: 'group_moderation',
    anchor: 'community.group_moderation',
    routePath: '/community/groups/:groupId/moderation',
  },
  {
    key: 'tour.group_moderator_queue',
    kind: 'tour',
    section: 'modules',
    sectionLabel: 'Kiểm duyệt trong phạm vi nhóm',
    title: 'Rà soát báo cáo vi phạm của nhóm',
    description:
      'Kiểm tra bài viết hoặc bình luận bị thành viên báo cáo trong nhóm, áp dụng biện pháp phù hợp quy ước cộng đồng và ghi lý do xử lý minh bạch.',
    actionGuide: Object.freeze([
      'Danh tính người báo cáo luôn được bảo vệ.',
      'Những trường hợp vượt phạm vi nhóm cần chuyển cấp cho Điều phối viên nền tảng.',
    ]),
    roles: ['group_moderator'],
    capability: 'group_moderation',
    anchor: 'community.group_moderation',
    routePath: '/community/groups/:groupId/moderation',
  },

  // ── Phần 4: Quy trình sử dụng chính ─────────────────────────────────────
  {
    key: 'tour.workflow_learner',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình học tập: Thị trường → Mục tiêu → Minh chứng',
    description:
      'Tìm việc làm IT phù hợp để nắm kỹ năng cần thiết, đặt mục tiêu để xem khoảng trống kỹ năng, gắn minh chứng thực tế vào lộ trình và check-in định kỳ để theo dõi tiến bộ.',
    actionGuide: Object.freeze([
      'Bước 1: Việc làm IT → lưu vị trí quan tâm vào Danh sách theo dõi.',
      'Bước 2: Hồ sơ & kỹ năng → đặt mục tiêu → làm Tự đánh giá kỹ năng & nộp minh chứng.',
      'Bước 3: Check-in định kỳ và trao đổi trong Cộng đồng học tập.',
    ]),
    roles: ['learner'],
    capability: 'learning_growth',
    anchor: 'growth.career_goals',
    routePath: '/growth/profile',
  },
  {
    key: 'tour.workflow_instructor',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình đồng hành: Hỗ trợ → Theo dõi → Cải tiến',
    description:
      'Giải quyết hồ sơ trong hàng đợi hỗ trợ, đọc nội dung người học chia sẻ và theo dõi cải tiến tại Bạn nói – Chúng tôi thực hiện. Giảng viên còn duyệt minh chứng được chia sẻ.',
    actionGuide: Object.freeze([
      'Kết hợp phản hồi thực tế với dữ liệu tổng hợp được phép xem để hỗ trợ kịp thời.',
    ]),
    roles: ['instructor', 'mentor'],
    capability: 'support_cases',
    anchor: 'support.case_queue',
    routePath: '/orgs/:orgId/support/cases',
  },
  {
    key: 'tour.workflow_org_admin',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình quản trị tổ chức: Phân quyền → Giám sát → Phê duyệt',
    description:
      'Phân công đúng vai trò cho thành viên đã xác minh email, theo dõi báo cáo phân tích bảo vệ quyền riêng tư, phê duyệt đề xuất cải tiến và đối soát kiểm toán định kỳ.',
    actionGuide: Object.freeze([
      'Kiểm tra nhật ký kiểm toán sau mỗi đợt thay đổi vai trò lớn.',
    ]),
    roles: ['org_admin'],
    capability: 'organization_members',
    anchor: 'organization.direct_assignment',
    routePath: '/orgs/:orgId/admin/members',
  },
  {
    key: 'tour.workflow_employer',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình Nhà tuyển dụng: Đối chiếu thị trường → Kỹ năng chuẩn',
    description:
      'Xem Báo cáo thị trường để nắm xu hướng kỹ năng theo kỳ, sau đó tra cứu Từ điển kỹ năng và dữ liệu tổng hợp được phép xem để đối chiếu năng lực chuẩn.',
    actionGuide: Object.freeze([
      'Ưu tiên nguồn dữ liệu thực tế và kiểm tra ngày cập nhật gần nhất.',
    ]),
    roles: ['employer'],
    capability: 'market_insights',
    anchor: 'market.aggregate_insights',
    routePath: '/market/reports',
  },
  {
    key: 'tour.workflow_platform_admin',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình điều hành nền tảng: Thẩm định → Nhập dữ liệu → Kiểm toán',
    description:
      'Thẩm định 9 tiêu chí nguồn dữ liệu trước khi kích hoạt, nhập dữ liệu CSV qua bước xem trước/xác nhận và đối soát lịch sử thay đổi trên Nhật ký kiểm toán.',
    actionGuide: Object.freeze([
      'Luôn bảo đảm minh bạch nguồn gốc dữ liệu khi công bố báo cáo.',
    ]),
    roles: ['platform_admin'],
    capability: 'platform_market_ops',
    anchor: 'platform.market_sources',
    routePath: '/platform-admin/market/sources',
  },
  {
    key: 'tour.workflow_platform_mod',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình kiểm duyệt: Rà soát → Xử lý → Ghi nhận',
    description:
      'Mở Hàng đợi kiểm duyệt, xem ngữ cảnh báo cáo vi phạm, áp dụng biện pháp phù hợp quy ước cộng đồng và ghi lý do xử lý rõ ràng.',
    actionGuide: Object.freeze([
      'Bảo vệ quyền riêng tư của người báo cáo trong mọi quyết định xử lý.',
    ]),
    roles: ['platform_moderator'],
    capability: 'platform_review',
    anchor: 'platform.review',
    routePath: '/platform-admin/moderation',
  },
  {
    key: 'tour.workflow_group_mod',
    kind: 'tour',
    section: 'workflows',
    sectionLabel: 'Quy trình sử dụng chính',
    title: 'Chu trình điều phối nhóm: Tiếp nhận → Xử lý đúng phạm vi',
    description:
      'Mở hàng đợi kiểm duyệt của nhóm, rà soát nội dung bị báo cáo, ghi lý do rõ ràng khi ẩn hoặc khôi phục nội dung và chuyển cấp nếu vượt phạm vi nhóm.',
    actionGuide: Object.freeze([
      'Chỉ xử lý các nội dung thuộc nhóm bạn được giao phụ trách.',
    ]),
    roles: ['group_moderator'],
    capability: 'group_moderation',
    anchor: 'community.group_moderation',
    routePath: '/community/groups/:groupId/moderation',
  },

  // ── Danh sách tùy chọn & gợi ý theo ngữ cảnh ────────────────────────────
  {
    key: 'checklist.profile',
    kind: 'checklist',
    section: 'completion',
    sectionLabel: 'Hoàn tất thiết lập',
    title: 'Kiểm tra cài đặt tài khoản và giao diện',
    description: 'Chọn giao diện Sáng, Tối hoặc theo hệ thống và xác nhận thông tin hiển thị của bạn.',
    roles: STANDARD_ROLES,
    capability: 'account_settings',
    anchor: 'app.account',
    routePath: '/settings/account',
    optional: true,
  },
  {
    key: 'checklist.first_goal',
    kind: 'checklist',
    section: 'completion',
    sectionLabel: 'Hoàn tất thiết lập',
    title: 'Tạo mục tiêu nghề nghiệp đầu tiên',
    description: 'Mở Hồ sơ & kỹ năng để chọn vai trò mục tiêu và xem phân tích Khoảng cách kỹ năng.',
    roles: ['learner'],
    capability: 'learning_growth',
    anchor: 'growth.career_goals',
    routePath: '/growth/profile',
    optional: true,
  },
  {
    key: 'hint.workspace',
    kind: 'hint',
    contextKey: 'workspace.home',
    section: 'navigation',
    sectionLabel: 'Tổng quan và điều hướng',
    title: 'Chuyển không gian làm việc khi cần',
    description: 'Không gian tổ chức sẽ thay đổi bộ công cụ hiển thị. Không gian cá nhân luôn được tách biệt rõ ràng.',
    roles: ORG_ROLES,
    capability: 'workspace',
    anchor: 'app.context_switcher',
    routePath: '/app',
  },
]);

const KEY = /^[a-z][a-z0-9_.-]{0,79}$/u;
const VERSION = /^\d+\.\d+$/u;
const VALID_SECTIONS = new Set(['welcome', 'navigation', 'modules', 'workflows', 'completion']);

function validateCatalog(catalog) {
  const keys = new Set();
  for (const step of catalog) {
    if (!step || !KEY.test(step.key) || keys.has(step.key)) throw new Error('Invalid onboarding catalog key');
    if (!['welcome', 'tour', 'checklist', 'hint'].includes(step.kind) || !Array.isArray(step.roles) || step.roles.length === 0) {
      throw new Error('Invalid onboarding catalog entry');
    }
    if (!step.title?.trim() || !step.description?.trim() || typeof step.capability !== 'string' || !KEY.test(step.capability)) {
      throw new Error('Invalid onboarding catalog content');
    }
    if (step.section && !VALID_SECTIONS.has(step.section)) throw new Error('Invalid onboarding section');
    if (step.kind === 'hint' && (typeof step.contextKey !== 'string' || !KEY.test(step.contextKey))) {
      throw new Error('Invalid onboarding hint key');
    }
    keys.add(step.key);
  }
  if (!VERSION.test(ONBOARDING_PROGRAM_VERSION)) throw new Error('Invalid onboarding program version');
}

validateCatalog(RAW_CATALOG);

export function createOnboardingCatalogPort(catalog = RAW_CATALOG) {
  validateCatalog(catalog);
  return Object.freeze({
    version: ONBOARDING_PROGRAM_VERSION,
    majorVersion: ONBOARDING_MAJOR_VERSION,
    listForRoles(roles) {
      const allowed = new Set(roles);
      return catalog
        .filter((entry) => entry.roles.some((role) => allowed.has(role)))
        .map(({ roles: _roles, ...entry }) => Object.freeze({ ...entry }));
    },
  });
}

export function invalidOnboardingRequest(message = 'Yêu cầu hướng dẫn không hợp lệ.') {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message });
}

export function onboardingStaleVersion() {
  return new AppError({
    statusCode: 409,
    code: 'ONBOARDING_VERSION_STALE',
    message: 'Trạng thái hướng dẫn đã thay đổi. Vui lòng tải lại trang và thử lại.',
  });
}
