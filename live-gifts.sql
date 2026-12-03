CREATE TABLE IF NOT EXISTS gift_wallets (
 user_id uuid PRIMARY KEY REFERENCES users(id),
 balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0)
);
CREATE TABLE IF NOT EXISTS gift_topups (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id),
 coins integer NOT NULL CHECK (coins IN (100,500,1000,2500,5000)),
 amount_kurus integer GENERATED ALWAYS AS (coins * 50) STORED,
 payment_reference text NOT NULL UNIQUE CHECK (length(payment_reference) BETWEEN 4 AND 100),
 receipt text CHECK (length(receipt) <= 2000000),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 reviewed_at timestamptz,
 reviewed_by uuid REFERENCES users(id)
);
-- Convert the generated legacy amount to a stored quote without rewriting any
-- historical amount. Keep the legacy insert default for a Render rollback.
DO $gift_pricing$
BEGIN
  PERFORM pg_advisory_xact_lock(57379803);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='gift_topups'::regclass
                 AND conname='gift_topups_price_v2_check') THEN
    ALTER TABLE gift_topups ALTER COLUMN amount_kurus DROP EXPRESSION IF EXISTS;
    ALTER TABLE gift_topups ALTER COLUMN amount_kurus SET NOT NULL;
    ALTER TABLE gift_topups DROP CONSTRAINT IF EXISTS gift_topups_coins_check;
    -- Keep this previous guard name so a code rollback can still start.
    ALTER TABLE gift_topups DROP CONSTRAINT IF EXISTS gift_topups_pricing_check;
    ALTER TABLE gift_topups ADD CONSTRAINT gift_topups_pricing_check CHECK (amount_kurus>0);
    ALTER TABLE gift_topups ADD CONSTRAINT gift_topups_price_v2_check CHECK (
      (coins BETWEEN 100000 AND 2000000 AND coins % 100000=0 AND amount_kurus=coins*3/5)
      OR (coins IN (100,500,1000,2500,5000) AND amount_kurus IN (coins*3/5,coins*50))
    );
  END IF;
END
$gift_pricing$;
CREATE OR REPLACE FUNCTION gift_topup_legacy_amount() RETURNS trigger LANGUAGE plpgsql AS $legacy$
BEGIN
  IF NEW.amount_kurus IS NULL THEN NEW.amount_kurus := NEW.coins * 50; END IF;
  RETURN NEW;
END
$legacy$;
CREATE OR REPLACE TRIGGER gift_topup_legacy_amount_guard BEFORE INSERT ON gift_topups
FOR EACH ROW EXECUTE FUNCTION gift_topup_legacy_amount();

CREATE INDEX IF NOT EXISTS gift_topups_approved_user_idx
  ON gift_topups(user_id) INCLUDE (coins) WHERE status='approved';

CREATE TABLE IF NOT EXISTS gift_ledger (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id),
 delta bigint NOT NULL,
 reason text NOT NULL CHECK (reason IN ('topup','gift','admin_adjustment','admin_gift')),
 actor_id uuid NOT NULL REFERENCES users(id),
 topup_id uuid UNIQUE REFERENCES gift_topups(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
DO $rocket_ledger$
BEGIN
  PERFORM pg_advisory_xact_lock(57379804);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='gift_ledger'::regclass
               AND conname='gift_ledger_reasons_v2_check') THEN
    ALTER TABLE gift_ledger DROP CONSTRAINT IF EXISTS gift_ledger_reason_check;
    ALTER TABLE gift_ledger ADD CONSTRAINT gift_ledger_reasons_v2_check
      CHECK (reason IN ('topup','gift','admin_adjustment','admin_gift','room_rocket'));
  END IF;
END
$rocket_ledger$;
CREATE INDEX IF NOT EXISTS gift_ledger_member_history ON gift_ledger(user_id, created_at) WHERE reason = 'gift';
CREATE TABLE IF NOT EXISTS gift_badges (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 badge text NOT NULL
);
ALTER TABLE gift_ledger ADD COLUMN IF NOT EXISTS gift_key text;

ALTER TABLE gift_badges DROP CONSTRAINT IF EXISTS gift_badges_badge_check;

CREATE TABLE IF NOT EXISTS voice_gift_deliveries (
 gift_id uuid PRIMARY KEY REFERENCES gift_ledger(id) ON DELETE CASCADE,
 room text NOT NULL,
 recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

-- Legacy deliveries remain intact and do not gain a score under later sessions.
ALTER TABLE voice_gift_deliveries ADD COLUMN IF NOT EXISTS participant_sid text;
ALTER TABLE voice_gift_deliveries ADD COLUMN IF NOT EXISTS face_value integer;
CREATE INDEX IF NOT EXISTS voice_gift_delivery_session_idx
  ON voice_gift_deliveries(room,recipient_id,participant_sid) INCLUDE (face_value)
  WHERE participant_sid IS NOT NULL AND face_value>0;

CREATE TABLE IF NOT EXISTS live_gift_deliveries (
 gift_id uuid PRIMARY KEY REFERENCES gift_ledger(id) ON DELETE CASCADE,
 room text NOT NULL,
 recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

ALTER TABLE gift_ledger ADD COLUMN IF NOT EXISTS gift_xp integer CHECK (gift_xp >= 0);

ALTER TABLE gift_ledger ADD COLUMN IF NOT EXISTS uses_level_curve boolean NOT NULL DEFAULT false;

ALTER TABLE gift_ledger ADD COLUMN IF NOT EXISTS uses_hard_curve boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS broadcaster_guilds (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  emblem text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS broadcaster_guild_name_idx ON broadcaster_guilds(lower(name));
CREATE TABLE IF NOT EXISTS broadcaster_guild_members (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  guild_id uuid NOT NULL REFERENCES broadcaster_guilds(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS broadcaster_guild_invites (
  guild_id uuid REFERENCES broadcaster_guilds(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(guild_id,user_id)
);
CREATE TABLE IF NOT EXISTS broadcaster_quota (
  gift_id uuid PRIMARY KEY REFERENCES gift_ledger(id) ON DELETE CASCADE,
  recipient uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guild_id uuid REFERENCES broadcaster_guilds(id) ON DELETE SET NULL,
  points numeric(12,1) NOT NULL CHECK(points>0),
  quota_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Europe/Istanbul')::date)
);
CREATE INDEX IF NOT EXISTS broadcaster_quota_recipient_day_idx ON broadcaster_quota(recipient,quota_day);
CREATE INDEX IF NOT EXISTS broadcaster_quota_guild_day_idx ON broadcaster_quota(guild_id,quota_day);

CREATE SEQUENCE IF NOT EXISTS broadcaster_guild_public_id_seq START WITH 1001;
ALTER TABLE broadcaster_guilds ADD COLUMN IF NOT EXISTS public_id bigint;
ALTER TABLE broadcaster_guilds ALTER COLUMN public_id SET DEFAULT nextval('broadcaster_guild_public_id_seq');
UPDATE broadcaster_guilds SET public_id=nextval('broadcaster_guild_public_id_seq') WHERE public_id IS NULL;
ALTER TABLE broadcaster_guilds ALTER COLUMN public_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS broadcaster_guild_public_id_idx ON broadcaster_guilds(public_id);
CREATE TABLE IF NOT EXISTS broadcaster_guild_requests (
  guild_id uuid REFERENCES broadcaster_guilds(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(guild_id,user_id)
);

CREATE TABLE IF NOT EXISTS broadcaster_guild_applications (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  emblem text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS broadcaster_guild_pending_idx
  ON broadcaster_guild_applications(user_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS broadcaster_name_styles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  emoji text,
  show_guild boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS broadcaster_guild_registration (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  guild_id uuid NOT NULL
);
INSERT INTO broadcaster_guild_registration(user_id,guild_id)
SELECT user_id,guild_id FROM broadcaster_guild_members ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION enforce_broadcaster_guild_registration() RETURNS trigger AS $$
BEGIN
  INSERT INTO broadcaster_guild_registration(user_id,guild_id) VALUES(NEW.user_id,NEW.guild_id)
  ON CONFLICT(user_id) DO UPDATE SET guild_id=EXCLUDED.guild_id
    WHERE broadcaster_guild_registration.guild_id=EXCLUDED.guild_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Yayıncı yalnızca ilk kayıt olduğu ajansya üye olabilir.' USING ERRCODE='23505',
      CONSTRAINT='broadcaster_guild_registration_pkey';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER broadcaster_guild_registration_guard
BEFORE INSERT OR UPDATE ON broadcaster_guild_members
FOR EACH ROW EXECUTE FUNCTION enforce_broadcaster_guild_registration();

ALTER TABLE broadcaster_guilds ADD COLUMN IF NOT EXISTS photo bytea;
ALTER TABLE broadcaster_guilds ADD COLUMN IF NOT EXISTS management boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS broadcaster_management_guild_idx
  ON broadcaster_guilds(management) WHERE management;

INSERT INTO broadcaster_guilds(id,owner_id,name,emblem,management)
SELECT '9e9904c5-f528-49e7-a2dd-a62ee51b2f25',id,'İZMİR','⚓',true
FROM users WHERE role='admin' AND public_id=1
ON CONFLICT DO NOTHING;
UPDATE broadcaster_guilds g SET name='İZMİR',management=true
FROM users u WHERE u.id=g.owner_id AND u.role='admin' AND u.public_id=1
  AND lower(g.name)=lower('İZMİR') AND NOT EXISTS(SELECT 1 FROM broadcaster_guilds WHERE management);
INSERT INTO broadcaster_guild_members(user_id,guild_id)
SELECT g.owner_id,g.id FROM broadcaster_guilds g WHERE g.management
  AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_members m WHERE m.user_id=g.owner_id)
  AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_registration r WHERE r.user_id=g.owner_id AND r.guild_id<>g.id)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS broadcaster_guild_exits (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  guild_id uuid NOT NULL REFERENCES broadcaster_guilds(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('owner_pending','admin_pending','rejected','approved')),
  owner_approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION transfer_broadcaster_guild(member_id uuid, source_id uuid, destination_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF source_id=destination_id OR NOT EXISTS(SELECT 1 FROM broadcaster_guilds WHERE id=destination_id) THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM broadcaster_guild_members m JOIN broadcaster_guilds g ON g.id=m.guild_id
    WHERE m.user_id=member_id AND m.guild_id=source_id AND g.owner_id<>member_id FOR UPDATE OF m;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE broadcaster_guild_registration SET guild_id=destination_id WHERE user_id=member_id;
  UPDATE broadcaster_guild_members SET guild_id=destination_id WHERE user_id=member_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION decide_broadcaster_guild_exit(actor_id uuid, member_id uuid, source_id uuid, decision_id uuid, stage text, approve boolean)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  request broadcaster_guild_exits%ROWTYPE;
  management_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(member_id::text,73441));
  SELECT * INTO request FROM broadcaster_guild_exits e
    WHERE e.user_id=member_id AND e.guild_id=source_id AND e.request_id=decision_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF stage='owner' AND request.status='owner_pending' AND EXISTS(
    SELECT 1 FROM broadcaster_guilds WHERE id=source_id AND owner_id=actor_id AND NOT management
  ) THEN
    UPDATE broadcaster_guild_exits SET status=CASE WHEN approve THEN 'admin_pending' ELSE 'rejected' END,
      owner_approved_by=CASE WHEN approve THEN actor_id END WHERE user_id=member_id;
    RETURN true;
  END IF;
  IF stage='admin' AND request.status='admin_pending' AND request.owner_approved_by<>actor_id
    AND EXISTS(SELECT 1 FROM users WHERE id=actor_id AND role='admin' AND NOT blocked) THEN
    IF approve THEN
      SELECT id INTO management_id FROM broadcaster_guilds WHERE management;
      IF management_id IS NULL OR NOT transfer_broadcaster_guild(member_id,source_id,management_id) THEN RETURN false; END IF;
    END IF;
    UPDATE broadcaster_guild_exits SET status=CASE WHEN approve THEN 'approved' ELSE 'rejected' END WHERE user_id=member_id;
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

ALTER TABLE broadcaster_guild_exits DROP CONSTRAINT IF EXISTS broadcaster_guild_exits_status_check;
ALTER TABLE broadcaster_guild_exits ADD CONSTRAINT broadcaster_guild_exits_status_check
  CHECK (status IN ('owner_pending','admin_pending','rejected','approved','transferred'));

CREATE OR REPLACE FUNCTION admin_transfer_broadcaster_guild(actor_id uuid, member_id uuid, source_id uuid, destination_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM users WHERE id=actor_id AND role='admin' AND NOT blocked) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(member_id::text,73441));
  IF NOT transfer_broadcaster_guild(member_id,source_id,destination_id) THEN RETURN false; END IF;
  UPDATE broadcaster_guild_exits SET status='transferred'
    WHERE user_id=member_id AND guild_id=source_id AND status IN ('owner_pending','admin_pending');
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION request_broadcaster_guild_exit(member_id uuid, source_id uuid, exit_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(member_id::text,73441));
  INSERT INTO broadcaster_guild_exits(user_id,guild_id,request_id,status)
  SELECT m.user_id,m.guild_id,exit_id,'owner_pending' FROM broadcaster_guild_members m
  JOIN broadcaster_guilds g ON g.id=m.guild_id
  WHERE m.user_id=member_id AND m.guild_id=source_id AND g.owner_id<>m.user_id AND NOT g.management
  ON CONFLICT(user_id) DO UPDATE SET guild_id=EXCLUDED.guild_id,request_id=EXCLUDED.request_id,
    status='owner_pending',requested_at=now(),owner_approved_by=NULL
  WHERE broadcaster_guild_exits.status IN ('approved','rejected','transferred')
    OR broadcaster_guild_exits.guild_id<>EXCLUDED.guild_id;
  RETURN FOUND;
END;
$$;

CREATE TABLE IF NOT EXISTS broadcaster_role_badges (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge text NOT NULL CHECK (badge IN ('presenter','agency-owner','chief-assistant')),
  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,badge)
);
