CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS app_organizer;
SET search_path TO app_organizer, public;
CREATE TABLE devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL UNIQUE,
 appset_hash text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 flags text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE referral_codes (
 code text PRIMARY KEY,
 device_id uuid NOT NULL UNIQUE REFERENCES devices(id)
);
CREATE TABLE referral_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 inviter_id uuid NOT NULL REFERENCES devices(id),
 invitee_id uuid NOT NULL UNIQUE REFERENCES devices(id),
 status text NOT NULL CHECK(status IN ('pending','qualified','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 qualified_at timestamptz,
 flag text,
 CHECK(inviter_id <> invitee_id)
);
CREATE INDEX referral_inviter_day ON referral_events(inviter_id,qualified_at);
CREATE TABLE entitlement_passes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 device_id uuid NOT NULL REFERENCES devices(id),
 source text NOT NULL CHECK(source IN ('referral','iap')),
 milestone integer,
 expires_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(device_id,source,milestone)
);
CREATE TABLE challenges (
 nonce text PRIMARY KEY, user_id uuid NOT NULL, action text NOT NULL,
 appset_hash text, expires_at timestamptz NOT NULL, consumed_at timestamptz
);
CREATE TABLE ad_rewards (
 nonce text PRIMARY KEY REFERENCES challenges(nonce),
 transaction_id text UNIQUE, verified_at timestamptz NOT NULL DEFAULT now(),
 used_at timestamptz
);
CREATE TABLE purchases (
 token_hash text PRIMARY KEY, device_id uuid NOT NULL REFERENCES devices(id),
 verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE idempotency (
 user_id uuid NOT NULL, route text NOT NULL, key text NOT NULL,
 body_hash text NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,route,key)
);
CREATE TABLE rate_limits (
 key text NOT NULL, bucket bigint NOT NULL, count integer NOT NULL,
 PRIMARY KEY(key,bucket)
);
-- Supabase exposes public tables through PostgREST unless access is restricted.
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE entitlement_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE ad_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON devices,referral_codes,referral_events,entitlement_passes,challenges,ad_rewards,purchases,idempotency,rate_limits FROM PUBLIC;
