CREATE TABLE IF NOT EXISTS accounts (
    id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner VARCHAR(50) NOT NULL UNIQUE,
    balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00
);

INSERT INTO accounts (owner, balance) 
VALUES
    ('Daniel', 100.00),
    ('Jane', 100.00);

CREATE TABLE IF NOT EXISTS doctors (
  name    text PRIMARY KEY,
  on_call boolean NOT NULL
);

INSERT INTO doctors (name, on_call) VALUES ('alice', true), ('bob', true);