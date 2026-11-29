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
CREATE TABLE IF NOT EXISTS gift_ledger (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id),
 delta bigint NOT NULL,
 reason text NOT NULL CHECK (reason IN ('topup','gift','admin_adjustment','admin_gift')),
 actor_id uuid NOT NULL REFERENCES users(id),
 topup_id uuid UNIQUE REFERENCES gift_topups(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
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
    RAISE EXCEPTION 'Yayıncı yalnızca ilk kayıt olduğu loncaya üye olabilir.' USING ERRCODE='23505',
      CONSTRAINT='broadcaster_guild_registration_pkey';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER broadcaster_guild_registration_guard
BEFORE INSERT OR UPDATE ON broadcaster_guild_members
FOR EACH ROW EXECUTE FUNCTION enforce_broadcaster_guild_registration();
