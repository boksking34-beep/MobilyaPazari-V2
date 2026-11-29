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
