/** The synthetic content used by seed-showcase.js. Edit here to change what the demo shows. */

export const ACCOUNTS = Object.freeze([
  'platform-admin', 'platform-mod', 'org-admin', 'instructor', 'mentor', 'employer', 'group-mod',
  ...Array.from({ length: 10 }, (_, i) => `learner-a${String(i + 1).padStart(2, '0')}`),
  ...Array.from({ length: 9 }, (_, i) => `learner-b${String(i + 1).padStart(2, '0')}`),
  ...Array.from({ length: 10 }, (_, i) => `learner-c${String(i + 1).padStart(2, '0')}`),
]);

const core = 'core_required';
const nice = 'nice_to_have';

export const ROLES = Object.freeze([
  { code: 'demo-software-engineer', name: 'Software Engineer', track: 'software_engineering', requirements: [['JavaScript', core, 35], ['SQL', core, 35], ['Automated Testing', core, 30]] },
  { code: 'demo-data-engineer', name: 'Data Engineer', track: 'ai_data', requirements: [['SQL', core, 40], ['Python', core, 35], ['Data Pipelines', core, 25]] },
  { code: 'demo-data-ai', name: 'Data / AI Engineer', track: 'ai_data', requirements: [['Python', core, 40], ['Machine Learning', core, 35], ['SQL', nice, 25]] },
  { code: 'demo-devops-cloud', name: 'DevOps / Cloud Engineer', track: 'cloud_infrastructure', requirements: [['Linux', core, 30], ['Docker', core, 30], ['Kubernetes', nice, 20], ['CI/CD', core, 20]] },
  { code: 'demo-security', name: 'Security Engineer', track: 'software_engineering', requirements: [['Information Security', core, 50], ['Linux', core, 30], ['Python', nice, 20]] },
  { code: 'demo-qa', name: 'QA / Test Engineer', track: 'software_engineering', requirements: [['Automated Testing', core, 50], ['JavaScript', nice, 25], ['Git', core, 25]] },
]);

const VN = 'vn_onsite_hybrid';
const REMOTE = 'vn_eligible_remote';
const INTL = 'international_labeled';

// [role, title, company, level, geography, location, skills, monthly salary in VND or null]
export const POSTINGS = Object.freeze([
  ['Software Engineer', 'Lập trình viên Frontend', 'Demo Sông Hồng Tech', 'fresher', VN, 'Hà Nội', ['JavaScript', 'React', 'HTML', 'Git'], 12_000_000],
  ['Software Engineer', 'Backend Developer Node.js', 'Demo Mekong Software', 'junior', VN, 'TP. Hồ Chí Minh', ['JavaScript', 'Node.js Backend', 'SQL', 'REST API'], 18_000_000],
  ['Software Engineer', 'Full Stack Developer', 'Demo Hải Vân Labs', 'mid', REMOTE, 'Remote (Vietnam)', ['TypeScript', 'React', 'Node.js Backend', 'SQL'], 28_000_000],
  ['Software Engineer', 'Java Backend Engineer', 'Demo Trường Sơn Digital', 'senior', VN, 'Đà Nẵng', ['Java', 'Spring Boot', 'SQL', 'Docker'], 40_000_000],
  ['Software Engineer', 'Thực tập sinh Lập trình Web', 'Demo Sen Việt Studio', 'intern', VN, 'Hà Nội', ['JavaScript', 'HTML', 'Git'], 5_000_000],
  ['Software Engineer', 'TypeScript Developer', 'Demo Cửu Long Cloud', 'junior', REMOTE, 'Remote (APAC)', ['TypeScript', 'JavaScript', 'Automated Testing', 'Git'], null],
  ['Software Engineer', 'Lead Software Engineer', 'Demo Northwind', 'lead_other', INTL, 'Singapore', ['Java', 'AWS', 'CI/CD'], null],
  ['Data Engineer', 'Data Engineer', 'Demo Mekong Software', 'junior', VN, 'TP. Hồ Chí Minh', ['SQL', 'Python', 'Data Pipelines'], 20_000_000],
  ['Data Engineer', 'Kỹ sư Dữ liệu (Fresher)', 'Demo Sông Hồng Tech', 'fresher', VN, 'Hà Nội', ['SQL', 'Python', 'Git'], 13_000_000],
  ['Data Engineer', 'Senior Data Platform Engineer', 'Demo Hải Vân Labs', 'senior', REMOTE, 'Remote (Vietnam)', ['SQL', 'Data Pipelines', 'AWS', 'Docker'], 45_000_000],
  ['Data Engineer', 'ETL Developer', 'Demo Northwind', 'mid', INTL, 'Tokyo', ['SQL', 'Data Pipelines', 'Linux'], null],
  ['Data / AI Engineer', 'AI Engineer (LLM)', 'Demo Trường Sơn Digital', 'junior', VN, 'Đà Nẵng', ['Python', 'Large Language Models', 'REST API'], 22_000_000],
  ['Data / AI Engineer', 'Machine Learning Engineer', 'Demo Cửu Long Cloud', 'mid', REMOTE, 'Remote (Vietnam)', ['Python', 'Machine Learning', 'SQL', 'Docker'], 35_000_000],
  ['Data / AI Engineer', 'Thực tập sinh Phân tích Dữ liệu', 'Demo Sen Việt Studio', 'intern', VN, 'Hà Nội', ['SQL', 'Python'], 6_000_000],
  ['Data / AI Engineer', 'Applied Scientist', 'Demo Northwind', 'senior', INTL, 'Berlin', ['Python', 'Machine Learning', 'Large Language Models'], null],
  ['DevOps / Cloud Engineer', 'DevOps Engineer', 'Demo Cửu Long Cloud', 'junior', VN, 'TP. Hồ Chí Minh', ['Linux', 'Docker', 'CI/CD', 'Git'], 19_000_000],
  ['DevOps / Cloud Engineer', 'Cloud Engineer AWS', 'Demo Hải Vân Labs', 'mid', REMOTE, 'Remote (Vietnam)', ['AWS', 'Terraform', 'Linux', 'Kubernetes'], 32_000_000],
  ['DevOps / Cloud Engineer', 'Site Reliability Engineer', 'Demo Northwind', 'senior', INTL, 'Sydney', ['Kubernetes', 'Linux', 'Python'], null],
  ['DevOps / Cloud Engineer', 'Kỹ sư Vận hành Hệ thống', 'Demo Sông Hồng Tech', 'fresher', VN, 'Hải Phòng', ['Linux', 'Docker', 'Git'], 11_000_000],
  ['Security Engineer', 'Chuyên viên An toàn Thông tin', 'Demo Trường Sơn Digital', 'junior', VN, 'Hà Nội', ['Information Security', 'Linux'], 17_000_000],
  ['Security Engineer', 'Application Security Engineer', 'Demo Hải Vân Labs', 'mid', REMOTE, 'Remote (Vietnam)', ['Information Security', 'Python', 'CI/CD'], 33_000_000],
  ['Security Engineer', 'SOC Analyst', 'Demo Mekong Software', 'fresher', VN, 'TP. Hồ Chí Minh', ['Information Security', 'Linux', 'SQL'], 12_000_000],
  ['QA / Test Engineer', 'QA Engineer', 'Demo Sen Việt Studio', 'junior', VN, 'Đà Nẵng', ['Automated Testing', 'JavaScript', 'Git'], 14_000_000],
  ['QA / Test Engineer', 'Automation Test Engineer', 'Demo Mekong Software', 'mid', REMOTE, 'Remote (Vietnam)', ['Automated Testing', 'TypeScript', 'CI/CD'], 25_000_000],
  ['QA / Test Engineer', 'Thực tập sinh Kiểm thử', 'Demo Sông Hồng Tech', 'intern', VN, 'Hà Nội', ['Automated Testing', 'Git'], 4_500_000],
]);

export const GOVERNANCE_SOURCES = Object.freeze([
  { key: 'demo-candidate-board', name: 'DEMO Nguồn chờ thẩm định', status: 'candidate' },
  { key: 'demo-hidden-board', name: 'DEMO Nguồn đang tạm ẩn', status: 'hidden' },
]);

export const LEARNERS = Object.freeze([
  {
    account: 'learner-a01', role: 'Software Engineer', goal: 'DEMO: Sẵn sàng cho vị trí Backend Junior', level: 'beginner',
    skills: [['JavaScript', 'intermediate', 'self_reported']],
    evidence: [['JavaScript', 'DEMO: Trang danh sách công việc', 'portfolio', 'unreviewed']],
    roadmap: [['Automated Testing', 'DEMO: Viết kiểm thử cho API', 'not_started', 'high'], ['Node.js Backend', 'DEMO: Xây REST API có phân quyền', 'completed', 'medium']],
    journals: [['DEMO: Tuần 1 - bắt đầu với async', 'Hiểu thêm về Promise và xử lý lỗi. Cần luyện kiểm thử.'], ['DEMO: Ghi chú về SQL index', 'Index giúp truy vấn nhanh hơn nhưng làm ghi chậm lại.']],
    shareJournalWith: 'mentor',
  },
  {
    account: 'learner-a02', role: 'Data / AI Engineer', goal: 'DEMO: Trở thành kỹ sư AI', level: 'intermediate',
    headline: 'DEMO: Sinh viên năm cuối ngành Khoa học dữ liệu', bio: 'Hồ sơ minh họa.',
    skills: [['Python', 'intermediate', 'verified'], ['SQL', 'beginner', 'self_reported'], ['Git', 'intermediate', 'self_reported']],
    evidence: [['Python', 'DEMO: Mô hình dự đoán điểm', 'github', 'approved'], ['SQL', 'DEMO: Bộ truy vấn báo cáo', 'external_document', 'pending_review']],
    roadmap: [['Machine Learning', 'DEMO: Học hồi quy và đánh giá mô hình', 'in_progress', 'high'], ['SQL', 'DEMO: Luyện window function', 'not_started', 'medium']],
    journals: [['DEMO: Nhật ký mô hình đầu tiên', 'Chia tập train/test và tránh rò rỉ dữ liệu.']],
  },
  {
    account: 'learner-a03', role: 'DevOps / Cloud Engineer', goal: 'DEMO: Vận hành ứng dụng trên cloud', level: 'explorer',
    headline: 'DEMO: Người chuyển ngành sang DevOps', bio: 'Hồ sơ minh họa.',
    skills: [['Linux', 'beginner', 'self_reported'], ['Docker', 'beginner', 'assessed']],
    evidence: [['Docker', 'DEMO: Đóng gói ứng dụng Node', 'github', 'pending_review']],
    roadmap: [['CI/CD', 'DEMO: Tự động hóa build và test', 'blocked', 'high'], ['Kubernetes', 'DEMO: Chạy cụm thử nghiệm', 'not_started', 'low']],
    journals: [['DEMO: Lỗi đầu tiên với Docker', 'Quên khai báo .dockerignore làm image quá lớn.']],
  },
  {
    account: 'learner-a04', role: 'QA / Test Engineer', goal: 'DEMO: Kiểm thử tự động', level: 'beginner',
    headline: 'DEMO: Tester thủ công muốn học automation', bio: 'Hồ sơ minh họa.',
    skills: [['Git', 'beginner', 'self_reported'], ['JavaScript', 'beginner', 'self_reported']],
    evidence: [['JavaScript', 'DEMO: Kịch bản kiểm thử đăng nhập', 'github', 'pending_review']],
    roadmap: [['Automated Testing', 'DEMO: Học viết test end-to-end', 'in_progress', 'high']],
    journals: [['DEMO: Ca kiểm thử dễ vỡ', 'Chờ theo trạng thái thay vì chờ theo thời gian.']],
  },
  {
    account: 'learner-b01', role: 'Security Engineer', goal: 'DEMO: An toàn ứng dụng web', level: 'beginner',
    headline: 'DEMO: Quan tâm bảo mật ứng dụng', bio: 'Hồ sơ minh họa.',
    skills: [['Information Security', 'beginner', 'self_reported'], ['Python', 'beginner', 'self_reported']],
    evidence: [['Python', 'DEMO: Công cụ kiểm tra header', 'github', 'unreviewed']],
    roadmap: [['Linux', 'DEMO: Ôn quyền và tiến trình Linux', 'not_started', 'medium']],
    journals: [['DEMO: OWASP Top 10', 'Ghi chú về kiểm soát truy cập bị lỗi.']],
  },
]);

// [confidence, difficulty, note]
export const PERSONAL_PULSES = Object.freeze([
  [4, 2, 'Hoàn thành mục tiêu tuần'], [3, 4, 'Còn vướng phần bất đồng bộ'], [5, 2, 'Tự tin hơn sau buổi mentor'],
]);

export const TOPICS = Object.freeze(['Bất đồng bộ', 'Truy vấn SQL', 'Kiểm thử', 'Triển khai']);

export const CASES = Object.freeze([
  { sender: 'learner-a02', topic: 'DEMO: Cần thêm ví dụ về SQL', body: 'Phần JOIN nhiều bảng khó theo kịp.', audience: 'anonymous_mode', status: 'received', handler: null },
  { sender: 'learner-a03', topic: 'DEMO: Phòng lab thiếu máy ảo', body: 'Một số bạn không tạo được máy ảo.', audience: 'anonymous_mode', status: 'received', handler: null },
  { sender: 'learner-a04', topic: 'DEMO: Lịch kiểm tra trùng', body: 'Hai bài kiểm tra cùng một ngày.', audience: 'anonymous_mode', status: 'assigned', handler: 'instructor' },
  { sender: 'learner-a01', topic: 'DEMO: Tài liệu kiểm thử', body: 'Mong có tài liệu viết test cơ bản.', audience: 'anonymous_mode', status: 'in_progress', handler: 'instructor' },
  { sender: 'learner-a01', topic: 'DEMO: Giờ hỏi đáp buổi tối', body: 'Em đi làm ban ngày nên cần giờ hỏi đáp buổi tối.', audience: 'anonymous_mode', status: 'responded', handler: 'mentor', response: 'DEMO: Lớp sẽ mở thêm giờ hỏi đáp tối thứ Năm.' },
  { sender: 'learner-a05', topic: 'DEMO: Video bài giảng bị lỗi', body: 'Video tuần 3 không phát được.', audience: 'anonymous_mode', status: 'closed', handler: 'mentor', response: 'DEMO: Video đã được tải lên lại.' },
  { sender: 'learner-a06', topic: 'DEMO: Đề xuất đổi phòng', body: 'Phòng học hơi ồn.', audience: 'anonymous_mode', status: 'rejected', handler: null },
]);

export const PROPOSALS = Object.freeze([
  ['DEMO: Thêm buổi ôn SQL', 'draft', 'Nhiều học viên báo khó ở truy vấn nhiều bảng.'],
  ['DEMO: Cung cấp máy ảo dùng chung', 'approved', 'Máy cá nhân của học viên không đủ cấu hình.'],
  ['DEMO: Giãn lịch kiểm tra', 'in_progress', 'Các bài kiểm tra dồn vào cùng một tuần.'],
  ['DEMO: Quay lại video tuần 3', 'implemented', 'Video bị lỗi âm thanh.'],
  ['DEMO: Đổi toàn bộ giáo trình', 'rejected', 'Đề xuất thay giáo trình giữa kỳ.'],
  ['DEMO: Thêm lớp cuối tuần', 'deferred', 'Một số học viên bận trong tuần.'],
]);

export const YSWD = Object.freeze([
  ['DEMO: Bạn muốn thêm ví dụ SQL', 'received', 'Đã ghi nhận, đang tổng hợp.'],
  ['DEMO: Bạn muốn lịch kiểm tra thoáng hơn', 'under_review', 'Ban đào tạo đang xem lại lịch.'],
  ['DEMO: Bạn báo video bị lỗi', 'action_taken', 'Đã quay và tải lại video.'],
  ['DEMO: Bạn muốn đổi giáo trình', 'not_implemented', 'Giữ giáo trình đến hết kỳ để đảm bảo đầu ra.'],
]);

export const GROUPS = Object.freeze([
  {
    suffix: 511, visibility: 'public', name: 'DEMO Nhóm Python và Dữ liệu', topic: 'Python, SQL, Machine Learning',
    owner: 'learner-a02', moderator: 'group-mod', members: ['learner-a01', 'learner-a05', 'learner-b01'],
    // The moderator is asked to take over; one person was blocked for advertising.
    offerTo: 'group-mod', blocked: ['learner-b02', 'DEMO: Nhiều lần đăng quảng cáo.'],
    posts: [
      { author: 'learner-a02', type: 'discussion', title: 'DEMO: Chia sẻ lộ trình học pandas', body: 'Mình bắt đầu từ Series, DataFrame rồi tới gộp bảng.', comments: [['learner-a01', 'DEMO: Cảm ơn bạn, rất rõ ràng.']], reactions: [['learner-a01', 'helpful'], ['learner-a05', 'like']] },
      { author: 'learner-b01', type: 'discussion', title: 'DEMO: Khóa học giá rẻ cực sốc', body: 'Bài minh họa bị báo cáo để thử chức năng kiểm duyệt.', comments: [], reactions: [], reportedBy: 'learner-a05' },
    ],
  },
  {
    suffix: 512, visibility: 'restricted', name: 'DEMO Luyện phỏng vấn IT', topic: 'Phỏng vấn, CV',
    owner: 'mentor', members: ['learner-a03', 'learner-a04'], pending: ['learner-a07'],
    posts: [
      { author: 'learner-a03', type: 'q_and_a', title: 'DEMO: Trả lời câu hỏi về CI/CD thế nào?', body: 'Người phỏng vấn thường hỏi gì về pipeline?', comments: [['mentor', 'DEMO: Hãy kể một pipeline bạn đã tự làm và lỗi bạn đã sửa.']], reactions: [['learner-a04', 'insightful']] },
      { author: 'learner-a04', type: 'discussion', title: 'DEMO: Liên kết quảng cáo trong nhóm', body: 'Bài minh họa đã được chuyển lên kiểm duyệt nền tảng.', comments: [], reactions: [], reportedBy: 'learner-a03', escalated: true },
    ],
  },
  {
    suffix: 513, visibility: 'org_restricted', name: 'DEMO Lớp Alpha - nội bộ', topic: 'Trao đổi nội bộ lớp',
    owner: 'instructor', members: ['learner-a01', 'learner-a02', 'learner-a03', 'learner-a04'],
    posts: [
      { author: 'instructor', edited: true, type: 'discussion', title: 'DEMO: Lịch thực hành tuần này', body: 'Buổi thực hành vào chiều thứ Sáu.', comments: [['learner-a01', 'DEMO: Em đã nhận thông tin.']], reactions: [['learner-a02', 'thanks']] },
    ],
  },
]);

// [actor account, inside the demo organization, action code, target type, target reference]
export const AUDIT = Object.freeze([
  ['org-admin', true, 'ORG_MEMBER_DIRECT_ASSIGNMENT', 'org_membership', 'demo-member'],
  ['org-admin', true, 'ORG_MEMBER_ROLES_UPDATED', 'org_membership', 'demo-member'],
  ['org-admin', true, 'ORG_MEMBER_MEMBERSHIP_REVOKED', 'org_membership', 'demo-former-member'],
  ['platform-admin', true, 'PLATFORM_ORG_ADMIN_ASSIGNED', 'org_membership', 'demo-org-admin'],
  ['platform-admin', true, 'PLATFORM_ORG_STATUS_CHANGED', 'organization', 'demo-academy-active'],
  ['platform-admin', false, 'PLATFORM_ORG_DRAFT_CREATED', 'organization', 'demo-academy-pending'],
  ['platform-admin', false, 'PLATFORM_MODERATOR_GRANTED', 'user', 'demo-platform-moderator'],
  ['platform-admin', false, 'ACCOUNT_STATUS_CHANGED', 'user', 'demo-learner'],
]);
