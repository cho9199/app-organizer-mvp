CREATE TABLE app_organizer.api_challenges (
 nonce text PRIMARY KEY, user_id uuid NOT NULL, action text NOT NULL,
 appset_hash text, expires_at timestamptz NOT NULL, consumed_at timestamptz
);
CREATE TABLE app_organizer.api_ad_rewards (
 nonce text PRIMARY KEY REFERENCES app_organizer.api_challenges(nonce),
 transaction_id text UNIQUE, verified_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz
);
CREATE TABLE app_organizer.api_purchases (
 token_hash text PRIMARY KEY, device_id uuid NOT NULL REFERENCES app_organizer.devices(id),
 verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app_organizer.api_idempotency (
 user_id uuid NOT NULL, route text NOT NULL, key text NOT NULL, body_hash text NOT NULL,
 response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,route,key)
);
CREATE TABLE app_organizer.api_rate_limits (
 key text NOT NULL, bucket bigint NOT NULL, count integer NOT NULL, PRIMARY KEY(key,bucket)
);
ALTER TABLE app_organizer.entitlement_passes ADD COLUMN IF NOT EXISTS milestone integer;
CREATE UNIQUE INDEX IF NOT EXISTS entitlement_passes_device_source_milestone ON app_organizer.entitlement_passes(device_id,source,milestone);
ALTER TABLE app_organizer.api_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_organizer.api_ad_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_organizer.api_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_organizer.api_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_organizer.api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_organizer.api_challenges,app_organizer.api_ad_rewards,app_organizer.api_purchases,app_organizer.api_idempotency,app_organizer.api_rate_limits FROM PUBLIC,anon,authenticated;
