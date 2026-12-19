ALTER TABLE roleta.campaign
ADD COLUMN IF NOT EXISTS invalidated_draws jsonb NOT NULL DEFAULT '[]'::jsonb;
