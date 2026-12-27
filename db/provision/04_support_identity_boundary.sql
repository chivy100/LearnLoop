-- identity boundary. Run as a MySQL administrator (needs CREATE USER,
-- CREATE ROUTINE and SET_ANY_DEFINER) AFTER both migration profiles, including 016,
-- and AFTER 03_app_grants.sql. Safe to run again.
--
--   mysql -h 127.0.0.1 -P <port> -u <admin> -p learnloop_dev < db/provision/04_support_identity_boundary.sql
--
-- learnloop_identity  owns the routines. It stays locked: nobody signs in with it.
-- learnloop_approver  the independent Security & Privacy Approver. Locked until a
--                     password is set; it may only EXECUTE issue, revoke, release.
-- learnloop_app       may only EXECUTE the reveal routine.

CREATE USER IF NOT EXISTS 'learnloop_identity'@'localhost' ACCOUNT LOCK;
CREATE USER IF NOT EXISTS 'learnloop_approver'@'localhost' ACCOUNT LOCK;

-- GRANT only adds, so earlier broader rights of the app are taken away here.
REVOKE IF EXISTS SELECT, UPDATE, DELETE ON learnloop_dev.feedback_restricted_linkages FROM 'learnloop_app'@'localhost';
REVOKE IF EXISTS SELECT, INSERT, UPDATE, DELETE ON learnloop_dev.support_exceptional_approvals FROM 'learnloop_app'@'localhost';
REVOKE IF EXISTS UPDATE ON learnloop_dev.support_cases FROM 'learnloop_app'@'localhost';
GRANT UPDATE (status, assigned_handler_user_id, sender_rating, updated_at) ON learnloop_dev.support_cases TO 'learnloop_app'@'localhost';

GRANT SELECT, INSERT, UPDATE (consumed_at, consumed_request_id, revoked_at, revoked_reason_code, updated_at)
  ON learnloop_dev.support_exceptional_approvals TO 'learnloop_identity'@'localhost';
GRANT SELECT, INSERT, UPDATE (sender_visible_at)
  ON learnloop_dev.support_identity_disclosures TO 'learnloop_identity'@'localhost';
GRANT SELECT ON learnloop_dev.support_cases TO 'learnloop_identity'@'localhost';
GRANT SELECT ON learnloop_dev.feedback_restricted_linkages TO 'learnloop_identity'@'localhost';
GRANT SELECT (id, public_id, display_name, email_display, status) ON learnloop_dev.users TO 'learnloop_identity'@'localhost';
GRANT SELECT ON learnloop_dev.platform_role_grants TO 'learnloop_identity'@'localhost';
GRANT INSERT ON learnloop_dev.audit_logs TO 'learnloop_identity'@'localhost';

DROP PROCEDURE IF EXISTS learnloop_dev.sp_reveal_feedback_identity;
DROP PROCEDURE IF EXISTS learnloop_dev.sp_issue_support_approval;
DROP PROCEDURE IF EXISTS learnloop_dev.sp_revoke_support_approval;
DROP PROCEDURE IF EXISTS learnloop_dev.sp_release_disclosure_notice;

DELIMITER $$

-- Commits its own transaction before any identity is returned, so a caller cannot
-- roll back the consumption or the audit row after reading the result.
CREATE DEFINER = 'learnloop_identity'@'localhost' PROCEDURE learnloop_dev.sp_reveal_feedback_identity(
  IN p_ref_sha256 CHAR(64),
  IN p_case_ref CHAR(36),
  IN p_actor_user_id BIGINT UNSIGNED,
  IN p_reason VARCHAR(500),
  IN p_request_id CHAR(36)
)
SQL SECURITY DEFINER
MODIFIES SQL DATA
BEGIN
  DECLARE v_status VARCHAR(32) DEFAULT NULL;
  DECLARE v_id, v_case_id, v_feedback_id, v_actor, v_live_case_id, v_live_feedback_id, v_sender_id BIGINT UNSIGNED DEFAULT NULL;
  DECLARE v_case_ref, v_public_id CHAR(36) DEFAULT NULL;
  DECLARE v_target VARCHAR(64) DEFAULT NULL;
  DECLARE v_action VARCHAR(80) DEFAULT NULL;
  DECLARE v_expires, v_created, v_consumed, v_revoked, v_follow_up, v_now DATETIME(3) DEFAULT NULL;
  DECLARE v_notice VARCHAR(8) DEFAULT NULL;
  DECLARE v_linkage VARCHAR(16) DEFAULT 'unlinked';
  DECLARE v_name, v_email VARCHAR(320) DEFAULT NULL;
  DECLARE v_user_status VARCHAR(32) DEFAULT NULL;
  DECLARE CONTINUE HANDLER FOR NOT FOUND BEGIN END;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  -- A caller may set the session clock; expiry is judged on the server clock.
  SET SESSION timestamp = DEFAULT;

  START TRANSACTION;
  SET v_now = UTC_TIMESTAMP(3);

  SELECT id, support_case_id, feedback_id, case_ref, actor_user_id, target_type, action_code,
         expires_at, created_at, consumed_at, revoked_at, notice_policy, follow_up_at
    INTO v_id, v_case_id, v_feedback_id, v_case_ref, v_actor, v_target, v_action,
         v_expires, v_created, v_consumed, v_revoked, v_notice, v_follow_up
    FROM support_exceptional_approvals
   WHERE approval_ref_sha256 = p_ref_sha256
   FOR UPDATE;

  SELECT id, feedback_id INTO v_live_case_id, v_live_feedback_id
    FROM support_cases WHERE case_ref = p_case_ref;

  IF NOT EXISTS (
    SELECT 1 FROM users u
      JOIN platform_role_grants g ON g.user_id = u.id AND g.role_code = 'platform_admin' AND g.status = 'active'
     WHERE u.id = p_actor_user_id AND u.status = 'active'
  ) THEN
    SET v_status = 'actor_denied';
  ELSEIF p_reason IS NULL OR CHAR_LENGTH(TRIM(p_reason)) < 20 THEN
    SET v_status = 'reason_invalid';
  ELSEIF v_id IS NULL THEN
    SET v_status = 'invalid_or_expired';
  ELSEIF NOT (v_actor <=> p_actor_user_id AND v_case_ref <=> p_case_ref
      AND v_case_id <=> v_live_case_id AND v_feedback_id <=> v_live_feedback_id
      AND v_target <=> 'support_case' AND v_action <=> 'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS') THEN
    SET v_status = 'context_mismatch';
  ELSEIF v_revoked IS NOT NULL THEN
    SET v_status = 'revoked';
  ELSEIF v_consumed IS NOT NULL THEN
    SET v_status = 'already_used';
  ELSEIF v_now >= LEAST(v_expires, v_created + INTERVAL 15 MINUTE) THEN
    SET v_status = 'expired';
  END IF;

  IF v_status IS NOT NULL THEN
    INSERT INTO audit_logs (request_id, actor_user_id, organization_id, action_code, target_type, target_ref, outcome, metadata_json)
    VALUES (p_request_id, p_actor_user_id, (SELECT organization_id FROM support_cases WHERE case_ref = p_case_ref), 'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS', 'support_case', p_case_ref,
            'denied', JSON_OBJECT('reasonCode', v_status));
    COMMIT;
    SELECT v_status AS status_code, NULL AS linkage_status, NULL AS public_id, NULL AS display_name,
           NULL AS email_display, NULL AS user_status;
  ELSE
    UPDATE support_exceptional_approvals
       SET consumed_at = v_now, consumed_request_id = p_request_id, updated_at = v_now
     WHERE id = v_id;

    SELECT linkage_status, sender_user_id INTO v_linkage, v_sender_id
      FROM feedback_restricted_linkages WHERE feedback_id = v_feedback_id;
    IF v_linkage = 'active' AND v_sender_id IS NOT NULL THEN
      SELECT public_id, display_name, email_display, status INTO v_public_id, v_name, v_email, v_user_status
        FROM users WHERE id = v_sender_id;
    ELSE
      SET v_linkage = 'unlinked';
    END IF;

    INSERT INTO support_identity_disclosures
      (approval_id, support_case_id, actor_user_id, reason_text, disclosed_at, sender_visible_at, follow_up_at)
    VALUES (v_id, v_case_id, p_actor_user_id, TRIM(p_reason), v_now,
            IF(v_notice = 'notify', v_now, NULL), v_follow_up);
    INSERT INTO audit_logs (request_id, actor_user_id, organization_id, action_code, target_type, target_ref, outcome, reason_text, metadata_json)
    VALUES (p_request_id, p_actor_user_id, (SELECT organization_id FROM support_cases WHERE case_ref = p_case_ref), 'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS', 'support_case', p_case_ref,
            'success', TRIM(p_reason),
            JSON_OBJECT('approvalId', v_id, 'linkageStatus', v_linkage, 'senderNotice', v_notice));
    COMMIT;
    SELECT 'consumed' AS status_code, v_linkage AS linkage_status, v_public_id AS public_id,
           v_name AS display_name, v_email AS email_display, v_user_status AS user_status;
  END IF;
END$$

CREATE DEFINER = 'learnloop_identity'@'localhost' PROCEDURE learnloop_dev.sp_issue_support_approval(
  IN p_ref_sha256 CHAR(64),
  IN p_case_ref CHAR(36),
  IN p_actor_public_id CHAR(36),
  IN p_ttl_minutes INT,
  IN p_approver_label VARCHAR(80),
  IN p_notice_policy VARCHAR(8),
  IN p_defer_reason VARCHAR(500),
  IN p_follow_up_days INT
)
SQL SECURITY DEFINER
MODIFIES SQL DATA
BEGIN
  DECLARE v_case_id, v_feedback_id, v_actor_id, v_id BIGINT UNSIGNED DEFAULT NULL;
  DECLARE v_now DATETIME(3);
  DECLARE CONTINUE HANDLER FOR NOT FOUND BEGIN END;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SET SESSION timestamp = DEFAULT;
  START TRANSACTION;
  SET v_now = UTC_TIMESTAMP(3);

  SELECT id, feedback_id INTO v_case_id, v_feedback_id FROM support_cases WHERE case_ref = p_case_ref;
  SELECT u.id INTO v_actor_id FROM users u
    JOIN platform_role_grants g ON g.user_id = u.id AND g.role_code = 'platform_admin' AND g.status = 'active'
   WHERE u.public_id = p_actor_public_id AND u.status = 'active';

  IF v_case_id IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'support case not found'; END IF;
  IF v_actor_id IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'executor is not an active platform administrator'; END IF;
  IF p_ref_sha256 IS NULL OR NOT REGEXP_LIKE(p_ref_sha256, '^[0-9a-f]{64}$', 'c') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'approval hash is not a SHA-256 digest'; END IF;
  IF p_ttl_minutes IS NULL OR p_ttl_minutes < 1 OR p_ttl_minutes > 15 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ttl must be 1 to 15 minutes'; END IF;
  IF p_approver_label IS NULL OR CHAR_LENGTH(TRIM(p_approver_label)) < 3 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'approver label is required'; END IF;
  IF p_notice_policy IS NULL OR p_notice_policy NOT IN ('notify', 'defer') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'notice policy must be notify or defer'; END IF;
  IF p_notice_policy = 'defer' AND (p_defer_reason IS NULL OR CHAR_LENGTH(TRIM(p_defer_reason)) < 20
      OR p_follow_up_days IS NULL OR p_follow_up_days < 1 OR p_follow_up_days > 90) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'deferring needs a reason and a follow-up of 1 to 90 days'; END IF;

  INSERT INTO support_exceptional_approvals
    (approval_ref_sha256, support_case_id, feedback_id, case_ref, actor_user_id, target_type, action_code,
     expires_at, approver_label, notice_policy, defer_reason, follow_up_at, created_at, updated_at)
  VALUES (p_ref_sha256, v_case_id, v_feedback_id, p_case_ref, v_actor_id, 'support_case',
          'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS', v_now + INTERVAL p_ttl_minutes MINUTE, TRIM(p_approver_label),
          p_notice_policy, IF(p_notice_policy = 'defer', TRIM(p_defer_reason), NULL),
          IF(p_notice_policy = 'defer', v_now + INTERVAL p_follow_up_days DAY, NULL), v_now, v_now);
  SET v_id = LAST_INSERT_ID();
  INSERT INTO audit_logs (organization_id, action_code, target_type, target_ref, outcome, metadata_json)
  VALUES ((SELECT organization_id FROM support_cases WHERE case_ref = p_case_ref), 'SUPPORT_APPROVAL_ISSUED', 'support_case', p_case_ref, 'success',
          JSON_OBJECT('approvalId', v_id, 'approver', TRIM(p_approver_label), 'account', USER(), 'ttlMinutes', p_ttl_minutes));
  COMMIT;
  SELECT v_id AS approval_id, v_now + INTERVAL p_ttl_minutes MINUTE AS expires_at;
END$$

-- One way: a revoked or consumed approval never becomes usable again.
CREATE DEFINER = 'learnloop_identity'@'localhost' PROCEDURE learnloop_dev.sp_revoke_support_approval(
  IN p_approval_id BIGINT UNSIGNED,
  IN p_reason_code VARCHAR(64),
  IN p_approver_label VARCHAR(80)
)
SQL SECURITY DEFINER
MODIFIES SQL DATA
BEGIN
  DECLARE v_case_ref CHAR(36) DEFAULT NULL;
  DECLARE v_changed INT DEFAULT 0;
  DECLARE CONTINUE HANDLER FOR NOT FOUND BEGIN END;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SET SESSION timestamp = DEFAULT;
  IF p_reason_code IS NULL OR NOT REGEXP_LIKE(p_reason_code, '^[A-Z0-9_]{3,64}$', 'c') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'reason code must be A-Z, 0-9 or underscore'; END IF;
  IF p_approver_label IS NULL OR CHAR_LENGTH(TRIM(p_approver_label)) < 3 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'approver label is required'; END IF;

  START TRANSACTION;
  UPDATE support_exceptional_approvals
     SET revoked_at = UTC_TIMESTAMP(3), revoked_reason_code = p_reason_code, updated_at = UTC_TIMESTAMP(3)
   WHERE id = p_approval_id AND consumed_at IS NULL AND revoked_at IS NULL;
  SET v_changed = ROW_COUNT();
  IF v_changed = 1 THEN
    SELECT case_ref INTO v_case_ref FROM support_exceptional_approvals WHERE id = p_approval_id;
    INSERT INTO audit_logs (organization_id, action_code, target_type, target_ref, outcome, metadata_json)
    VALUES ((SELECT organization_id FROM support_cases WHERE case_ref = v_case_ref), 'SUPPORT_APPROVAL_REVOKED', 'support_case', v_case_ref, 'success',
            JSON_OBJECT('approvalId', p_approval_id, 'approver', TRIM(p_approver_label), 'account', USER(), 'reasonCode', p_reason_code));
  END IF;
  COMMIT;
  SELECT v_changed AS revoked;
END$$

CREATE DEFINER = 'learnloop_identity'@'localhost' PROCEDURE learnloop_dev.sp_release_disclosure_notice(
  IN p_approval_id BIGINT UNSIGNED,
  IN p_approver_label VARCHAR(80)
)
SQL SECURITY DEFINER
MODIFIES SQL DATA
BEGIN
  DECLARE v_changed INT DEFAULT 0;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SET SESSION timestamp = DEFAULT;
  IF p_approver_label IS NULL OR CHAR_LENGTH(TRIM(p_approver_label)) < 3 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'approver label is required'; END IF;

  START TRANSACTION;
  UPDATE support_identity_disclosures SET sender_visible_at = UTC_TIMESTAMP(3)
   WHERE approval_id = p_approval_id AND sender_visible_at IS NULL;
  SET v_changed = ROW_COUNT();
  IF v_changed = 1 THEN
    INSERT INTO audit_logs (organization_id, action_code, target_type, target_ref, outcome, metadata_json)
    VALUES ((SELECT c.organization_id FROM support_exceptional_approvals a JOIN support_cases c ON c.id = a.support_case_id WHERE a.id = p_approval_id), 'SUPPORT_DISCLOSURE_NOTICE_RELEASED', 'support_approval', CAST(p_approval_id AS CHAR), 'success',
            JSON_OBJECT('approver', TRIM(p_approver_label), 'account', USER()));
  END IF;
  COMMIT;
  SELECT v_changed AS released;
END$$

DELIMITER ;

GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_reveal_feedback_identity TO 'learnloop_app'@'localhost';
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_issue_support_approval TO 'learnloop_approver'@'localhost';
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_revoke_support_approval TO 'learnloop_approver'@'localhost';
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_release_disclosure_notice TO 'learnloop_approver'@'localhost';

-- A routine whose definer is not its creator also needs EXECUTE for that definer.
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_reveal_feedback_identity TO 'learnloop_identity'@'localhost';
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_issue_support_approval TO 'learnloop_identity'@'localhost';
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_revoke_support_approval TO 'learnloop_identity'@'localhost';
GRANT EXECUTE ON PROCEDURE learnloop_dev.sp_release_disclosure_notice TO 'learnloop_identity'@'localhost';
