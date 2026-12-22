-- The Research Report cache age compares queries.created_at / query_results.generated_at with NOW().
-- As TIMESTAMP (no time zone) the comparison depended on the session time zone; as TIMESTAMPTZ it does not.
-- Existing values are read as the time zone the database session was in when they were written
-- (the database default), which is how they were stored. Idempotent: only converts a column that is still TIMESTAMP.
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'queries' AND column_name = 'created_at') = 'timestamp without time zone' THEN
    ALTER TABLE queries ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE current_setting('TimeZone');
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'query_results' AND column_name = 'generated_at') = 'timestamp without time zone' THEN
    ALTER TABLE query_results ALTER COLUMN generated_at TYPE TIMESTAMPTZ USING generated_at AT TIME ZONE current_setting('TimeZone');
  END IF;
END $$;
