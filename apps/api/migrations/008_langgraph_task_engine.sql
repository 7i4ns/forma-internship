-- AI-owned task orchestration only. Existing business tables remain unchanged.
ALTER TABLE ai_chat_messages DROP CONSTRAINT ai_chat_messages_type_check;
ALTER TABLE ai_chat_messages ADD CONSTRAINT ai_chat_messages_type_check
 CHECK(type IN ('text','table','chart','report','confirmation','tool','task'));

ALTER TABLE ai_task_record DROP CONSTRAINT ai_task_record_operation_type_check;
ALTER TABLE ai_task_record ADD CONSTRAINT ai_task_record_operation_type_check
 CHECK(operation_type IS NULL OR operation_type IN ('create','update','delete','batch-delete','batch-update'));

ALTER TABLE ai_write_approval DROP CONSTRAINT ai_write_approval_operation_type_check;
ALTER TABLE ai_write_approval ADD CONSTRAINT ai_write_approval_operation_type_check
 CHECK(operation_type IN ('create','update','delete','batch-delete','batch-update'));
ALTER TABLE ai_write_approval DROP CONSTRAINT ai_write_approval_task_id_key;
ALTER TABLE ai_write_approval ADD COLUMN approval_level smallint NOT NULL DEFAULT 1 CHECK(approval_level BETWEEN 1 AND 2);
ALTER TABLE ai_write_approval ADD COLUMN required_approvals smallint NOT NULL DEFAULT 1 CHECK(required_approvals BETWEEN 1 AND 2 AND required_approvals>=approval_level);
ALTER TABLE ai_write_approval ADD COLUMN engine_managed boolean NOT NULL DEFAULT false;
ALTER TABLE ai_write_approval ADD CONSTRAINT ai_write_approval_task_level_unique UNIQUE(task_id,approval_level);
CREATE INDEX ai_write_approval_engine_idx ON ai_write_approval(task_id,engine_managed,approval_level);
