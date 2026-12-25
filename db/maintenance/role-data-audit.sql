-- Kiểm tra dữ liệu vai trò. CHỈ ĐỌC: toàn bộ là SELECT trong một giao dịch READ ONLY.
-- Chạy trước khi áp migration 020–022 và trước mọi việc dọn dữ liệu. Không tự thu hồi hay đoán dữ liệu:
-- mỗi dòng trả về là một trường hợp để người quản trị quyết định.
--
-- Tài khoản cần dùng: một tài khoản có SELECT trên schema (ví dụ tài khoản quản trị database).
-- Tài khoản ứng dụng cũng đọc được các bảng nghiệp vụ.
--   mysql --host=<host> --port=<port> --user=<user> -p <schema> < db/maintenance/role-data-audit.sql

SET SESSION TRANSACTION READ ONLY;
START TRANSACTION;

SELECT 'Q01 tổ hợp vai trò không hợp lệ trong cùng tổ chức (D2)' AS kiem_tra;
SELECT om.user_id, om.organization_id, GROUP_CONCAT(mr.role_code ORDER BY mr.role_code) AS roles
  FROM org_memberships om JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active'
 WHERE om.status = 'active'
 GROUP BY om.id, om.user_id, om.organization_id
HAVING roles NOT IN ('learner', 'instructor', 'mentor', 'employer', 'org_admin', 'instructor,mentor', 'mentor,instructor');

SELECT 'Q02 tư cách thành viên đang hoạt động nhưng không có vai trò' AS kiem_tra;
SELECT om.id, om.user_id, om.organization_id FROM org_memberships om
 WHERE om.status = 'active'
   AND NOT EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active');

SELECT 'Q03 vai trò còn hiệu lực trên tư cách đã thu hồi' AS kiem_tra;
SELECT mr.id, om.user_id, om.organization_id, mr.role_code FROM membership_roles mr
  JOIN org_memberships om ON om.id = mr.org_membership_id
 WHERE mr.status = 'active' AND om.status <> 'active';

SELECT 'Q04 tài khoản theo trạng thái và xác minh email' AS kiem_tra;
SELECT status, email_verified_at IS NOT NULL AS verified, COUNT(*) AS total FROM users GROUP BY status, verified;

SELECT 'Q05 xung đột Admin/Moderator, hoặc quyền nền tảng cùng Org Admin (mục III)' AS kiem_tra;
SELECT p.user_id, GROUP_CONCAT(DISTINCT p.role_code) AS platform_roles,
       GROUP_CONCAT(DISTINCT om.organization_id) AS org_admin_of
  FROM platform_role_grants p
  LEFT JOIN org_memberships om ON om.user_id = p.user_id AND om.status = 'active'
   AND EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = 'org_admin')
 WHERE p.status = 'active' AND p.role_code <> 'learner'
 GROUP BY p.user_id
HAVING COUNT(DISTINCT p.role_code) > 1 OR org_admin_of IS NOT NULL;

SELECT 'Q06 số Platform Admin được tính là đang hoạt động (D5)' AS kiem_tra;
SELECT COUNT(*) AS active_platform_admins FROM platform_role_grants p JOIN users u ON u.id = p.user_id
 WHERE p.status = 'active' AND p.role_code = 'platform_admin' AND u.status = 'active' AND u.email_verified_at IS NOT NULL;

SELECT 'Q07 tổ chức đã duyệt không còn Org Admin hợp lệ' AS kiem_tra;
SELECT o.id, o.slug FROM organizations o
 WHERE o.status = 'approved' AND NOT EXISTS (
   SELECT 1 FROM org_memberships om JOIN users u ON u.id = om.user_id
     JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = 'org_admin'
    WHERE om.organization_id = o.id AND om.status = 'active' AND u.status = 'active' AND u.email_verified_at IS NOT NULL);

SELECT 'Q08 phân công lớp của người không còn vai trò hướng dẫn' AS kiem_tra;
SELECT a.id, a.cohort_id, a.org_membership_id, a.role_scope FROM instructor_assignments a
  JOIN org_memberships om ON om.id = a.org_membership_id
 WHERE a.status = 'active' AND (om.status <> 'active' OR NOT EXISTS (
   SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = a.role_scope));

SELECT 'Q09 mục chia sẻ của người không còn là Employer' AS kiem_tra;
SELECT g.id, g.organization_id, g.org_membership_id, g.share_code FROM org_share_grants g
 WHERE g.status = 'active' AND NOT EXISTS (
   SELECT 1 FROM org_memberships om JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code = 'employer'
    WHERE om.id = g.org_membership_id AND om.status = 'active' AND om.organization_id = g.organization_id);

SELECT 'Q10 đề xuất chưa được duyệt mà không biết người tạo (D6; chỉ chạy được sau migration 020)' AS kiem_tra;
SELECT COUNT(*) AS proposals_unknown_author,
       SUM(status IN ('draft', 'under_review', 'deferred')) AS still_waiting
  FROM improvement_proposals WHERE created_by_user_id IS NULL;

SELECT 'Q11 quyền nền tảng learner cũ còn lại (không còn ý nghĩa vai trò)' AS kiem_tra;
SELECT status, COUNT(*) AS total FROM platform_role_grants WHERE role_code = 'learner' GROUP BY status;

SELECT 'Q12 vai trò nhóm: nhóm đang hoạt động không có đúng một chủ nhóm' AS kiem_tra;
SELECT g.id, SUM(m.role_code = 'group_owner' AND m.status = 'active') AS owners
  FROM study_groups g LEFT JOIN group_memberships m ON m.study_group_id = g.id
 WHERE g.status = 'active' GROUP BY g.id HAVING owners IS NULL OR owners <> 1;

SELECT 'Q13 thành viên nhóm nội bộ không còn thuộc tổ chức' AS kiem_tra;
SELECT m.id, m.study_group_id, m.user_id FROM group_memberships m JOIN study_groups g ON g.id = m.study_group_id
 WHERE g.visibility = 'org_restricted' AND m.status = 'active' AND NOT EXISTS (
   SELECT 1 FROM org_memberships om WHERE om.organization_id = g.organization_id AND om.user_id = m.user_id AND om.status = 'active');

SELECT 'Q14 dòng quyền trùng nhau (không được có)' AS kiem_tra;
SELECT 'platform' AS scope, user_id AS holder, role_code, COUNT(*) AS total FROM platform_role_grants WHERE status = 'active' GROUP BY user_id, role_code HAVING total > 1
UNION ALL
SELECT 'org', org_membership_id, role_code, COUNT(*) FROM membership_roles WHERE status = 'active' GROUP BY org_membership_id, role_code HAVING COUNT(*) > 1;

SELECT 'Q15 quyền nền tảng đang hoạt động không có nhật ký cấp' AS kiem_tra;
SELECT p.user_id, p.role_code, p.granted_at, p.granted_by_user_id FROM platform_role_grants p
 WHERE p.status = 'active' AND p.role_code <> 'learner' AND p.granted_by_user_id IS NULL;

SELECT 'Q16 đề xuất cũ đã duyệt mà không biết người tạo (rà theo rủi ro bằng nhật ký; không sửa dữ liệu)' AS kiem_tra;
SELECT p.id, p.organization_id, p.status,
       (SELECT COUNT(*) FROM audit_logs a WHERE a.target_type = 'improvement_proposal' AND a.target_ref = CAST(p.id AS CHAR)) AS audit_rows
  FROM improvement_proposals p
 WHERE p.created_by_user_id IS NULL AND p.status NOT IN ('draft', 'under_review', 'deferred', 'rejected');

SELECT 'Q17 sự cố bảo mật chưa hậu kiểm (chỉ chạy được sau migration 021)' AS kiem_tra;
SELECT id, user_id, incident_ref, opened_at FROM account_security_incidents WHERE reviewed_at IS NULL;

SELECT 'Q18 báo cáo đang chờ chưa có người nhận (chỉ chạy được sau migration 021)' AS kiem_tra;
SELECT status, severity, COUNT(*) AS total FROM content_reports
 WHERE status IN ('open', 'under_review', 'escalated') AND assigned_to_user_id IS NULL GROUP BY status, severity;

ROLLBACK;
