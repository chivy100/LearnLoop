-- Forward migration: enforce source-scoped normalized URL uniqueness for CSV imports
-- without breaking external sync rows (which remain keyed by external_record_id and keep
-- source_url_fingerprint NULL). Existing rows are left NULL so duplicate legacy data never
-- blocks migration; new CSV inserts populate SHA-256('learnloop:market-posting-url:v1\n' + lower(url)).

ALTER TABLE job_postings
  ADD COLUMN source_url_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER dedup_fingerprint,
  ADD UNIQUE KEY uq_jp_source_url_fp (data_source_id, source_url_fingerprint);
