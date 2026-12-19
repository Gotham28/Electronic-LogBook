-- 0065: Multi-file image and PDF attachments for opt-in training-book portfolio entries.
-- Additive schema only. No department is enrolled, and existing training_entries and
-- training_images rows are preserved unchanged.
-- Developer rollback after disabling uploads and exporting/cleaning up R2 objects:
--   DROP TRIGGER IF EXISTS training_attachment_cleanup_after_delete ON training_attachments;
--   DROP FUNCTION IF EXISTS queue_deleted_training_attachment();
--   DROP TABLE IF EXISTS training_attachments;
--   DROP TABLE IF EXISTS training_attachment_cleanup;
CREATE TABLE training_attachments (
  id uuid PRIMARY KEY,
  entry_id integer NOT NULL REFERENCES training_entries(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  content_type text NOT NULL CHECK (
    content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  ),
  byte_size integer NOT NULL,
  caption text CHECK (caption IS NULL OR char_length(caption) <= 240),
  CONSTRAINT training_attachments_byte_size_check CHECK (
    byte_size BETWEEN 1 AND CASE WHEN content_type = 'application/pdf' THEN 10485760 ELSE 5242880 END
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX training_attachments_entry_id_idx
  ON training_attachments (entry_id, created_at, id);

CREATE TABLE training_attachment_cleanup (
  id uuid PRIMARY KEY,
  ready_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX training_attachment_cleanup_ready_at_idx
  ON training_attachment_cleanup (ready_at);

CREATE FUNCTION queue_deleted_training_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO training_attachment_cleanup (id) VALUES (OLD.id) ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$;

CREATE TRIGGER training_attachment_cleanup_after_delete
  AFTER DELETE ON training_attachments
  FOR EACH ROW EXECUTE FUNCTION queue_deleted_training_attachment();
