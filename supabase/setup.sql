BEGIN;
CREATE SCHEMA IF NOT EXISTS roleta;
REVOKE ALL ON SCHEMA roleta FROM PUBLIC;
SET LOCAL search_path TO roleta, pg_catalog;
CREATE TABLE IF NOT EXISTS campaign (
    singleton boolean PRIMARY KEY CHECK (singleton),
    winner_phone text, drawn_at timestamptz
  );
  ALTER TABLE campaign ADD COLUMN IF NOT EXISTS invalidated_draws jsonb NOT NULL DEFAULT '[]'::jsonb;
  INSERT INTO campaign (singleton) VALUES (true) ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS inventory (
    shop integer NOT NULL CHECK (shop IN (1, 2)),
    prize text NOT NULL,
    initial integer NOT NULL,
    remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND initial),
    PRIMARY KEY (shop, prize)
  );
  CREATE TABLE IF NOT EXISTS participants (
    phone text PRIMARY KEY, name text NOT NULL, shop integer NOT NULL CHECK (shop IN (1, 2)),
    prize text, consent text NOT NULL, request_id uuid NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (shop, prize) REFERENCES inventory (shop, prize)
  );
ALTER TABLE campaign ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE participants ENABLE ROW LEVEL SECURITY;
INSERT INTO inventory (shop, prize, initial, remaining) VALUES
(1,'mochila',5,5),
(2,'mochila',2,2),
(1,'bone',12,12),
(2,'bone',6,6),
(1,'tubo',5,5),
(2,'tubo',2,2),
(1,'kit',4,4),
(2,'kit',2,2),
(1,'estojo',14,14),
(2,'estojo',8,8),
(1,'caderno',10,10),
(2,'caderno',5,5),
(1,'bolsa',4,4),
(2,'bolsa',1,1),
(1,'guess',18,18),
(2,'guess',15,15),
(1,'cordao',6,6),
(2,'cordao',3,3),
(1,'suporte',3,3),
(2,'suporte',1,1),
(1,'selfie',2,2),
(2,'selfie',1,1),
(1,'toalhas',5,5),
(2,'toalhas',2,2),
(1,'power',2,2),
(2,'power',1,1),
(1,'guarda',4,4),
(2,'guarda',2,2),
(1,'biotrue',10,10),
(2,'biotrue',5,5),
(1,'saco',7,7),
(2,'saco',2,2),
(1,'cabo',3,3),
(2,'cabo',1,1),
(1,'total',12,12),
(2,'total',6,6),
(1,'multi',2,2),
(2,'multi',1,1)
ON CONFLICT DO NOTHING;
COMMIT;
