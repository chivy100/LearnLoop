import { t } from '../../i18n/locale.js';
import { GLOSSARY_VI, ORG_ROLE_LABELS_VI, PLATFORM_ROLE_LABELS_VI } from '../../i18n/vi.js';
import { formatWorkspaceName } from '../../components/ui/display-hygiene.js';
import { REPORT_REASON_LABELS } from '../community/community-shared.js';

const roleNames = (roles) => (roles ?? []).map((role) => ORG_ROLE_LABELS_VI[role] ?? role).join(', ');
const platformRole = (code) => PLATFORM_ROLE_LABELS_VI[code] ?? code;
const isPost = (params) => params.target !== 'comment';

const SHARED_ITEMS = Object.freeze({
  ORG_COMPARABLE_COHORT_PULSE: { name: t('Báo cáo so sánh tổng hợp các nhóm lớp'), page: 'education/analytics' },
  ORG_PUBLISHED_OUTCOMES: { name: t('Kết quả cải tiến đã công bố'), page: 'education/you-said-we-did' },
});

const PLATFORM_REQUESTS = '/platform-admin/users#platform-governance-title';
const orgPage = (item, page) => (item.organization ? `/orgs/${encodeURIComponent(item.organization.publicId)}/${page}` : null);
const groupPage = (params, page = '') => (params.groupId ? `/community/groups/${encodeURIComponent(params.groupId)}${page}` : null);

function rolesChanged({ added = [], removed = [], roles = [] }, organization) {
  if (added.length > 0 && removed.length > 0) return t('Vai trò của bạn tại {organization} đã đổi thành: {roles}.', { organization, roles: roleNames(roles) });
  if (removed.length > 0) return t('Bạn không còn vai trò {roles} tại {organization}.', { organization, roles: roleNames(removed) });
  return t('Bạn có thêm vai trò {roles} tại {organization}.', { organization, roles: roleNames(added) });
}

/** Only the author receives this, so their own words may be quoted back to say which one it was. */
function contentModerated(params, group) {
  const sentence = moderationSentence(params, group);
  return params.excerpt ? t('{sentence} Nội dung: “{excerpt}”.', { sentence, excerpt: params.excerpt }) : sentence;
}

function moderationSentence(params, group) {
  const post = isPost(params);
  if (params.action === 'restore') return post ? t('Bài viết của bạn trong nhóm {group} đã được hiện lại.', { group }) : t('Bình luận của bạn trong nhóm {group} đã được hiện lại.', { group });
  const reason = REPORT_REASON_LABELS[params.reasonCategory] ?? REPORT_REASON_LABELS.other;
  if (params.action === 'warn') return post ? t('Bạn bị nhắc nhở về một bài viết trong nhóm {group}. Lý do: {reason}.', { group, reason }) : t('Bạn bị nhắc nhở về một bình luận trong nhóm {group}. Lý do: {reason}.', { group, reason });
  if (params.action === 'remove') return post ? t('Bài viết của bạn trong nhóm {group} đã bị gỡ. Lý do: {reason}.', { group, reason }) : t('Bình luận của bạn trong nhóm {group} đã bị gỡ. Lý do: {reason}.', { group, reason });
  return post ? t('Bài viết của bạn trong nhóm {group} đã bị ẩn. Lý do: {reason}.', { group, reason }) : t('Bình luận của bạn trong nhóm {group} đã bị ẩn. Lý do: {reason}.', { group, reason });
}

function reportHandled(result, group) {
  if (result === 'content_removed') return t('Báo cáo của bạn trong nhóm {group} đã được xử lý: nội dung không còn hiển thị.', { group });
  if (result === 'content_kept') return t('Báo cáo của bạn trong nhóm {group} đã được xem xét: nội dung được giữ lại.', { group });
  return t('Báo cáo của bạn trong nhóm {group} đã được xử lý.', { group });
}

function ownerOfferDecided(status, group) {
  if (status === 'accepted') return t('Lời mời làm chủ nhóm {group} đã được đồng ý. Bạn hiện là Điều phối viên của nhóm.', { group });
  if (status === 'cancelled') return t('Lời mời làm chủ nhóm {group} đã được rút lại.', { group });
  return t('Lời mời làm chủ nhóm {group} đã bị từ chối. Bạn vẫn là chủ nhóm.', { group });
}

function roleRequestDecided({ roleCode, action, status }) {
  const role = platformRole(roleCode);
  if (status === 'approved') return action === 'revoke' ? t('Đề nghị thu hồi quyền {role} đã đủ phê duyệt và có hiệu lực.', { role }) : t('Đề nghị cấp quyền {role} đã đủ phê duyệt và có hiệu lực.', { role });
  if (status === 'cancelled') return t('Đề nghị về quyền {role} đã bị hủy.', { role });
  return t('Đề nghị về quyền {role} đã bị từ chối.', { role });
}

function closureDecided(status) {
  if (status === 'approved') return t('Đề nghị đóng tài khoản của bạn đã được xác nhận. Tài khoản đó đã đóng.');
  if (status === 'closed_by_owner') return t('Đề nghị đóng tài khoản của bạn đã kết thúc vì chủ tài khoản tự đóng trước.');
  if (status === 'cancelled') return t('Đề nghị đóng tài khoản của bạn đã bị hủy.');
  return t('Đề nghị đóng tài khoản của bạn đã bị từ chối.');
}

function proposalDecided(status, title) {
  if (status === 'approved') return t('Đề xuất “{title}” đã được phê duyệt.', { title });
  if (status === 'rejected') return t('Đề xuất “{title}” đã bị từ chối. Mở đề xuất để xem lý do.', { title });
  return t('Đề xuất “{title}” đang tạm hoãn. Mở đề xuất để xem lý do.', { title });
}

function evidenceReviewed(outcome, organization) {
  if (outcome === 'approved') return t('Minh chứng của bạn đã được {organization} duyệt.', { organization });
  if (outcome === 'needs_revision') return t('Minh chứng của bạn cần chỉnh sửa trước khi {organization} duyệt.', { organization });
  return t('Minh chứng của bạn không được {organization} duyệt.', { organization });
}

/** `openOrganization` switches to that workspace; `to` is an address inside the app. */
const DESCRIBE = Object.freeze({
  ORG_MEMBER_ADDED: (item, organization) => ({ text: t('Bạn được thêm vào {organization} với vai trò: {roles}.', { organization, roles: roleNames(item.params.roles) }), openOrganization: true }),
  ORG_ROLES_CHANGED: (item, organization) => ({ text: rolesChanged(item.params, organization), openOrganization: true }),
  ORG_MEMBER_REMOVED: (item, organization) => ({ text: t('Bạn không còn là thành viên của {organization}.', { organization }) }),
  ORG_SHARE_GRANTED: (item, organization) => ({ text: t('{organization} đã chia sẻ với bạn: {name}.', { organization, name: SHARED_ITEMS[item.params.shareCode]?.name ?? t('nội dung mới') }), to: SHARED_ITEMS[item.params.shareCode] ? orgPage(item, SHARED_ITEMS[item.params.shareCode].page) : null }),
  ORG_SHARE_REVOKED: (item, organization) => ({ text: t('{organization} đã ngừng chia sẻ với bạn: {name}.', { organization, name: SHARED_ITEMS[item.params.shareCode]?.name ?? t('nội dung trước đây') }) }),
  ORG_APPROVED: (item, organization) => ({ text: t('{organization} đã được duyệt và bắt đầu hoạt động.', { organization }), openOrganization: true }),
  ORG_SUSPENDED: (item, organization) => ({ text: t('{organization} đang tạm khóa. Bạn chưa vào được tổ chức này, nhưng dữ liệu vẫn được giữ. Không gian cá nhân dùng bình thường.', { organization }) }),
  ORG_REOPENED: (item, organization) => ({ text: t('{organization} đã được mở lại. Bạn dùng tiếp được như trước.', { organization }), openOrganization: true }),
  ACCOUNT_SUSPENDED: () => ({ text: t('Tài khoản của bạn đã bị tạm khóa.') }),
  ACCOUNT_REOPENED: () => ({ text: t('Tài khoản của bạn đã được mở lại.') }),
  ACCOUNT_CLOSURE_WAITING: () => ({ text: t('Có đề nghị đóng một tài khoản cần bạn xác nhận hoặc từ chối.'), to: PLATFORM_REQUESTS }),
  ACCOUNT_CLOSURE_DECIDED: ({ params }) => ({ text: closureDecided(params.status), to: PLATFORM_REQUESTS }),
  ACCOUNT_INCIDENT_WAITING: () => ({ text: t('Một tài khoản Quản trị viên nền tảng vừa bị khóa vì sự cố bảo mật và cần người khác hậu kiểm.'), to: PLATFORM_REQUESTS }),
  COHORT_JOINED: (item, organization) => ({ text: t('Bạn được thêm vào khóa {cohort} tại {organization}.', { cohort: item.params.cohortName, organization }), openOrganization: true }),
  COHORT_REMOVED: (item, organization) => ({ text: t('Bạn không còn trong khóa {cohort} tại {organization}.', { cohort: item.params.cohortName, organization }) }),
  COHORT_STAFF_ASSIGNED: (item, organization) => ({ text: t('Bạn được phân công phụ trách khóa {cohort} tại {organization}.', { cohort: item.params.cohortName, organization }), openOrganization: true }),
  COHORT_STAFF_REMOVED: (item, organization) => ({ text: t('Bạn không còn phụ trách khóa {cohort} tại {organization}.', { cohort: item.params.cohortName, organization }) }),
  SUPPORT_CASE_ASSIGNED: (item, organization) => ({ text: t('Bạn được phân công xử lý một phản hồi tại {organization}.', { organization }), to: orgPage(item, `support/cases/${encodeURIComponent(item.params.caseRef)}`) }),
  SUPPORT_IDENTITY_REQUEST_WAITING: () => ({ text: t('Có đề nghị truy xuất danh tính đang chờ bạn.'), to: '/platform-admin/support-audit' }),
  SUPPORT_IDENTITY_REQUEST_CLOSED: (item, organization) => ({ text: item.params.status === 'declined'
    ? t('Đề nghị truy xuất danh tính của bạn tại {organization} bị từ chối.', { organization })
    : t('Đề nghị truy xuất danh tính của bạn tại {organization} đã được thực hiện.', { organization }), to: orgPage(item, `support/cases/${encodeURIComponent(item.params.caseRef)}`) }),
  SUPPORT_CASE_REASSIGNED: (item, organization) => ({ text: t('Một phản hồi bạn đang phụ trách tại {organization} đã chuyển cho người khác.', { organization }) }),
  SUPPORT_CASE_CLOSED: (item, organization) => ({ text: t('Một phản hồi bạn phụ trách tại {organization} đã được đóng.', { organization }), to: orgPage(item, `support/cases/${encodeURIComponent(item.params.caseRef)}`) }),
  EVIDENCE_WAITING: (item, organization) => ({ text: t('Bạn có minh chứng mới cần duyệt tại {organization}.', { organization }), to: orgPage(item, 'reviews/evidence') }),
  EVIDENCE_REVIEWED: (item, organization) => ({ text: evidenceReviewed(item.params.outcome, organization), to: '/growth/skills' }),
  JOURNAL_SHARED: (item, organization) => ({ text: t('Một người học tại {organization} đã chia sẻ nhật ký với bạn.', { organization }), to: orgPage(item, `shared-journals/${encodeURIComponent(item.params.journalId)}`) }),
  GROUP_JOIN_REQUESTED: ({ params }) => ({ text: t('Có người xin tham gia nhóm {group}.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_JOIN_APPROVED: ({ params }) => ({ text: t('Bạn đã được nhận vào nhóm {group}.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_JOIN_REJECTED: ({ params }) => ({ text: t('Yêu cầu tham gia nhóm {group} chưa được chấp nhận.', { group: params.groupName }) }),
  GROUP_MODERATOR_GRANTED: ({ params }) => ({ text: t('Bạn được giao làm điều phối viên nhóm {group}.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_MODERATOR_REVOKED: ({ params }) => ({ text: t('Bạn không còn là điều phối viên nhóm {group}.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_OWNER_RECEIVED: ({ params }) => ({ text: t('Bạn là chủ mới của nhóm {group}.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_OWNER_OFFERED: ({ params }) => ({ text: t('Bạn được mời làm chủ nhóm {group}. Hãy đồng ý hoặc từ chối.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_OWNER_OFFER_DECIDED: ({ params }) => ({ text: ownerOfferDecided(params.status, params.groupName), to: groupPage(params) }),
  GROUP_MEMBER_REMOVED: ({ params }) => ({ text: t('Bạn không còn là thành viên nhóm {group}.', { group: params.groupName }) }),
  GROUP_MEMBER_BLOCKED: ({ params }) => ({ text: t('Bạn không còn là thành viên nhóm {group} và hiện không tham gia lại được.', { group: params.groupName }) }),
  GROUP_MEMBER_UNBLOCKED: ({ params }) => ({ text: t('Bạn có thể tham gia lại nhóm {group}.', { group: params.groupName }), to: '/community' }),
  GROUP_ARCHIVED: ({ params }) => ({ text: t('Nhóm {group} đã được lưu trữ. Bạn vẫn đọc lại được.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_RESTORED: ({ params }) => ({ text: t('Nhóm {group} đã hoạt động trở lại.', { group: params.groupName }), to: groupPage(params) }),
  GROUP_COMMENT_RECEIVED: ({ params }) => ({ text: isPost(params) ? t('Bài viết của bạn trong nhóm {group} có bình luận mới.', { group: params.groupName }) : t('Bình luận của bạn trong nhóm {group} có trả lời mới.', { group: params.groupName }), to: groupPage(params, params.postId ? `?post=${encodeURIComponent(params.postId)}` : '') }),
  GROUP_REPORT_WAITING: ({ params }) => ({ text: t('Nhóm {group} có báo cáo vi phạm mới cần xem xét.', { group: params.groupName }), to: groupPage(params, '/moderation') }),
  PLATFORM_REPORT_WAITING: () => ({ text: t('Có báo cáo vi phạm mới được chuyển lên nền tảng để xem xét.'), to: '/platform-admin/moderation' }),
  REPORT_HANDLED: ({ params }) => ({ text: reportHandled(params.result, params.groupName) }),
  CONTENT_MODERATED: ({ params }) => ({ text: contentModerated(params, params.groupName), to: groupPage(params) }),
  PROPOSAL_WAITING: (item) => ({ text: t('Có đề xuất cải tiến đang chờ duyệt: “{title}”.', { title: item.params.title }), to: orgPage(item, 'education/proposals') }),
  PROPOSAL_ASSIGNED: (item) => ({ text: t('Bạn được giao phụ trách đề xuất “{title}”.', { title: item.params.title }), to: orgPage(item, 'education/proposals') }),
  PROPOSAL_DECIDED: (item) => ({ text: proposalDecided(item.params.status, item.params.title), to: orgPage(item, 'education/proposals') }),
  PROPOSAL_UPDATED: (item) => ({ text: t('Đề xuất “{title}” có tiến độ mới.', { title: item.params.title }), to: orgPage(item, 'education/proposals') }),
  PROPOSAL_DONE: (item) => ({ text: t('Đề xuất “{title}” đã làm xong và chờ đánh giá kết quả.', { title: item.params.title }), to: orgPage(item, 'education/proposals') }),
  OUTCOME_PUBLISHED: (item, organization) => ({ text: t('{organization} vừa cập nhật “{yswd}”.', { organization, yswd: GLOSSARY_VI.yswd }), to: orgPage(item, 'education/you-said-we-did') }),
  TAXONOMY_PROPOSAL_WAITING: () => ({ text: t('Có đề xuất thay đổi danh mục kỹ năng cần bạn duyệt.'), to: '/platform-admin/market/taxonomy' }),
  TAXONOMY_PROPOSAL_DECIDED: ({ params }) => ({ text: params.status === 'approved' ? t('Đề xuất danh mục “{term}” của bạn đã được phê duyệt.', { term: params.term }) : t('Đề xuất danh mục “{term}” của bạn đã bị từ chối. Mở lịch sử để xem lý do.', { term: params.term }), to: '/platform-admin/market/taxonomy' }),
  PLATFORM_ROLE_DECISION_WAITING: () => ({ text: t('Có đề nghị mới về quyền nền tảng cần bạn xem xét.'), to: PLATFORM_REQUESTS }),
  PLATFORM_ROLE_REQUEST_DECIDED: ({ params }) => ({ text: roleRequestDecided(params), to: PLATFORM_REQUESTS }),
  PLATFORM_ROLE_GRANTED: ({ params }) => ({ text: t('Bạn được cấp quyền {role}.', { role: platformRole(params.roleCode) }), to: params.roleCode === 'platform_moderator' ? '/platform-admin/moderation' : '/platform-admin/orgs' }),
  PLATFORM_ROLE_REVOKED: ({ params }) => ({ text: t('Quyền {role} của bạn đã được thu hồi.', { role: platformRole(params.roleCode) }) }),
});

export const DESCRIBED_EVENTS = Object.freeze(Object.keys(DESCRIBE));

/** What a notice says and where it leads, in the reader's language. */
export function describeNotification(item) {
  const organization = item.organization ? formatWorkspaceName(item.organization.name) : t('một tổ chức');
  const params = { ...item.params };
  // An internal group is named together with its organization; only people of that organization get such a notice.
  if (params.groupName && item.organization) params.groupName = t('{group} (nội bộ {organization})', { group: params.groupName, organization });
  const { text, to = null, openOrganization = false } = DESCRIBE[item.event]?.({ ...item, params }, organization) ?? { text: t('Có cập nhật liên quan tới tài khoản của bạn.') };
  return { text, to, openOrganization: openOrganization && Boolean(item.organization) };
}
