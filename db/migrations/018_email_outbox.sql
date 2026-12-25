-- SOURCE: F-06 (durable email dispatch; registration must not wait for the mail server)
-- BATCH: 018_email_outbox (forward-only)
-- The queue holds who is owed which kind of message. It never holds an address, a token or a link:
-- the one-time token is created when the message is sent.

CREATE TABLE email_outbox (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  mail_kind ENUM('email_verification', 'password_reset') NOT NULL,
  status ENUM('pending', 'sending', 'sent', 'failed', 'cancelled') NOT NULL DEFAULT 'pending',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL,
  locked_until DATETIME(3) NULL,
  last_error_code VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  sent_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_eo_due (status, next_attempt_at),
  KEY idx_eo_user_kind (user_id, mail_kind, created_at),
  CONSTRAINT fk_eo_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
