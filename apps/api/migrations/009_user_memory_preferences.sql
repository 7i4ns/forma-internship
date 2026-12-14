-- AI-only migration: structured long-term memory preferences.
-- Existing business tables remain unchanged.
ALTER TABLE ai_user_memory
 ADD COLUMN memory_type varchar(32) NOT NULL DEFAULT 'default_parameter',
 ADD COLUMN source varchar(24) NOT NULL DEFAULT 'manual',
 ADD COLUMN priority smallint NOT NULL DEFAULT 100,
 ADD COLUMN frequency integer NOT NULL DEFAULT 1,
 ADD COLUMN last_used_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN expires_at timestamptz,
 ADD COLUMN is_global boolean NOT NULL DEFAULT false;

ALTER TABLE ai_user_memory
 ADD CONSTRAINT ai_memory_type_check CHECK(memory_type IN ('common_filter','report_template','default_parameter')),
 ADD CONSTRAINT ai_memory_source_check CHECK(source IN ('automatic','manual','admin_default')),
 ADD CONSTRAINT ai_memory_priority_check CHECK(priority BETWEEN 0 AND 1000),
 ADD CONSTRAINT ai_memory_frequency_check CHECK(frequency BETWEEN 1 AND 2147483647),
 ADD CONSTRAINT ai_memory_global_source_check CHECK(NOT is_global OR source='admin_default');

CREATE INDEX ai_memory_preference_idx
 ON ai_user_memory(tenant_id,user_id,memory_type,priority DESC,frequency DESC,last_used_at DESC)
 WHERE NOT is_global;
CREATE INDEX ai_memory_global_idx
 ON ai_user_memory(tenant_id,memory_type,priority DESC,updated_at DESC)
 WHERE is_global;
CREATE INDEX ai_memory_expiry_idx ON ai_user_memory(expires_at) WHERE expires_at IS NOT NULL;
