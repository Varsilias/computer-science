CREATE TABLE IF NOT EXISTS accounts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    owner VARCHAR(50) NOT NULL UNIQUE,
    balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00
);

INSERT INTO accounts (owner, balance) 
VALUES
    ('Daniel', 100.00),
    ('Jane', 100.00);


CREATE TABLE doctors (
  name    VARCHAR(20) PRIMARY KEY,
  on_call BOOLEAN NOT NULL
);

INSERT INTO doctors (name, on_call) VALUES ('alice', true), ('bob', true);