# Isolation Lab — Notes

Predict first, then run. Wrong predictions are the most useful lines in this file.

## Setup log

- Versions actually running (from `SELECT version();`):
  - pg16: 16.16
  - pg19:
  - my84:
  - my97:
- Default isolation level observed:
  - Postgres: READ COMMITTED
  - MySQL: REPEATABLE READ
- Things that broke during setup, and the fix:
  - DBeaver ran both editors on **one shared connection**, so the second `BEGIN` failed with "there is already a transaction in progress". Fix: switched to two `psql` / `mysql` terminals (one connection each). Check with `SELECT pg_backend_pid();`: two different numbers = two connections.
  - Running a whole script (Alt+X) opened and closed the transaction instantly. Fix: run one statement at a time.

---

## Experiment template (copy per experiment)

### E_ — title
**Service(s):**
**Level:**
**Prediction:**

| Step | T1 | T2 | Result / value seen |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
| 3 | | | |

**What happened:**
**Exact error text (if any):**
**Why (in my words):**
**Surprise?**
**Same on the other version?**

---

## E1 — Two reads, two answers

### pg16 — Read Committed
**Service(s):** pg16
**Level:** Read Committed
**Prediction:** T1's first value changes before it commits, provided T2 changes the value and commits before T1 reads again.

| Step | T1 | T2 | Result / value seen |
|---|---|---|---|
| 1 | `BEGIN;` | | |
| 2 | `SELECT balance FROM accounts WHERE id = 1;` | | 80 |
| 3 | | `BEGIN;` | |
| 4 | | `UPDATE accounts SET balance = 120 WHERE id = 1;` | |
| 5 | | `COMMIT;` | |
| 6 | `SELECT balance FROM accounts WHERE id = 1;` | | **120** |
| 7 | `COMMIT;` | | |

**What happened:** The value T1 started with changed while T1 was still in its transaction and hadn't committed. T2 had started another transaction, updated the row T1 had read, and committed.
**Exact error text (if any):** None
**Why (in my words):** `read committed` literally means every statement reads the latest committed version of a row. Each statement takes a fresh snapshot.
**Surprise?** None
**Same on the other version?** Yes (pg19)

### pg16 — Repeatable Read

| Step | T1 | T2 | Result / value seen |
|---|---|---|---|
| 1 | `BEGIN ISOLATION LEVEL REPEATABLE READ;` | | |
| 2 | `SELECT balance FROM accounts WHERE id = 1;` | | 80 |
| 3 | | `BEGIN;` | |
| 4 | | `UPDATE accounts SET balance = 120 WHERE id = 1;` | |
| 5 | | `COMMIT;` | |
| 6 | `SELECT balance FROM accounts WHERE id = 1;` | | **80** (unchanged) |
| 7 | `COMMIT;` | | |
| 8 | `SELECT balance FROM accounts WHERE id = 1;` (new transaction) | | 120 |

> **Extra Note:** At Repeatable Read, T1's value never changes regardless of what T2 does. The value T1 sees at step 2 (**80**) is what it works with for its whole transaction. A third session at Read Committed saw T2's 120 straight away. Once T1 committed, its next read (a new transaction) saw 120 too.

### my84 — Read Committed
**Service(s):** my84
**Level:** Read Committed
**Prediction:** Same as Postgres.

| Step | T1 | T2 | Result / value seen |
|---|---|---|---|
| 0 | `SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;` | | |
| 1 | `START TRANSACTION;` | | |
| 2 | `SELECT balance FROM accounts WHERE id = 1;` | | 100 |
| 3 | | `START TRANSACTION;` | |
| 4 | | `UPDATE accounts SET balance = 80 WHERE id = 1;` | |
| 5 | | `COMMIT;` | |
| 6 | `SELECT balance FROM accounts WHERE id = 1;` | | **80** |
| 7 | `COMMIT;` | | |

**What happened:** Same as Postgres: T1's second read saw T2's committed value.
**Why (in my words):** Same as Postgres.
**Surprise?** None

### my84 — Repeatable Read
Same timeline with step 0 as `SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ;`. Step 6 returned **100** (unchanged).

> **Extra Note:** MySQL behaves the same as Postgres at READ COMMITTED and REPEATABLE READ for **reads**. One difference: MySQL's default isolation level is REPEATABLE READ; Postgres's is READ COMMITTED. (E4 shows that the two are **not** the same for writes.)

---

## E2 — When is the picture taken?

### Postgres (Repeatable Read)

**Run 1: nothing between `BEGIN` and T2's commit**

| Step | T1 | T2 | Result |
|---|---|---|---|
| 1 | `BEGIN ISOLATION LEVEL REPEATABLE READ;` | | |
| 2 | | `BEGIN;` | |
| 3 | | `UPDATE accounts SET balance = 60 WHERE id = 1;` | |
| 4 | | `COMMIT;` | |
| 5 | `SELECT balance FROM accounts WHERE id = 1;` | | **60**: T1 sees T2's commit |
| 6 | `COMMIT;` | | |

**Run 2: any statement straight after `BEGIN`**

| Step | T1 | T2 | Result |
|---|---|---|---|
| 1 | `BEGIN ISOLATION LEVEL REPEATABLE READ;` | | |
| 2 | `SELECT 1;` | | Snapshot taken here |
| 3 | | `BEGIN;` | |
| 4 | | `UPDATE accounts SET balance = 60 WHERE id = 1;` | |
| 5 | | `COMMIT;` | |
| 6 | `SELECT balance FROM accounts WHERE id = 1;` | | **Old value**: T2's commit is invisible |
| 7 | `COMMIT;` | | |

### MySQL (Repeatable Read)

| Step | T1 | T2 | Result |
|---|---|---|---|
| 1 | `START TRANSACTION;` | | |
| 2 | | `START TRANSACTION;` | |
| 3 | | `UPDATE accounts SET balance = 60 WHERE id = 1;` | |
| 4 | | `COMMIT;` | |
| 5 | `SELECT balance FROM accounts WHERE id = 1;` | | **60**: T1 sees T2's commit |
| 6 | `COMMIT;` | | |

Repeated with step 1 as `START TRANSACTION WITH CONSISTENT SNAPSHOT;`: step 5 returned the **old value**.

### Conclusion
- **MySQL:** the snapshot (read view) is taken at the first statement that reads data, **unless** the transaction starts with `START TRANSACTION WITH CONSISTENT SNAPSHOT;`, which takes it immediately.
- **Postgres:** the snapshot is taken at the first statement other than a transaction-control command (`BEGIN`, `SET TRANSACTION` and so on). It can be anything, even `SELECT 1;` or `SELECT pg_current_snapshot();`. It doesn't have to touch the row T2 updates.
- **Why it's still correct:** if T2 commits before T1's snapshot exists, then from T1's point of view T2 happened first. Repeatable read only promises that **once you've looked, your view won't change**.

---

## E3 — Look at the snapshots (partial run, Postgres only)

Not completed. What I learned from the partial run:

- **Every row version carries two stamps:** `xmin` = the transaction that **created** it; `xmax` = the transaction that **replaced or deleted** it (0 = nobody has, so it's the newest).
- **An UPDATE doesn't change a row in place.** It writes a new version and stamps the old one's `xmax`. With `pageinspect` I saw 25 versions of row 1 on one page: the whole history of my earlier experiments, chained by `t_ctid`.
- An aborted transaction leaves a dead version that nobody can see (lp 16: `xmin` 756, which was rolled back).
- **`pg_current_snapshot()` returns `xmin:xmax:running-list`.** A version is visible if its creator committed and is visible to my snapshot, and its replacer is 0, aborted, or not visible to my snapshot.
- While T1 (xid 765) had an uncommitted UPDATE, T1 saw its own new version (80) and T2 and O both saw the old version (100). Same row, two answers, at the same moment.
- T2's `UPDATE` on the same row **hung**: it was waiting for T1's row lock (the write–write conflict that E5 explores).
- `backend_xmin` in `pg_stat_activity` is what holds back VACUUM: old versions can't be removed while any snapshot might still need them.

---

## E4 — The MySQL lost update

**Scenario:** balance 100. T1 withdraws 30, T2 withdraws 50. Correct final balance: **20**.
**Service:** my84, Repeatable Read (the default).

### Run A: the write uses a number the app computed

| # | Terminal | Run | Note |
|---|---|---|---|
| 1 | T1 | `SELECT @@transaction_isolation;` | Confirm REPEATABLE-READ, the default |
| 2 | T2 | same | |
| 3 | T1 | `START TRANSACTION;` | |
| 4 | T1 | `SELECT balance FROM accounts WHERE id = 1;` | T1 "sees" 100 |
| 5 | T2 | `START TRANSACTION;` | |
| 6 | T2 | `SELECT balance FROM accounts WHERE id = 1;` | T2 "sees" 100 |
| 7 | T1 | `UPDATE accounts SET balance = 70 WHERE id = 1;` | 100 − 30, worked out "in the app" |
| 8 | T1 | `COMMIT;` | |
| 9 | T2 | `UPDATE accounts SET balance = 50 WHERE id = 1;` | 100 − 50, from T2's stale read |
| 10 | T2 | `COMMIT;` | |
| 11 | O | `SELECT balance FROM accounts WHERE id = 1;` | **50**: T1's withdrawal is lost |

### Run B: the database does the arithmetic

Reset to 100. Repeat steps 1–6, then:

| # | Terminal | Run | Result |
|---|---|---|---|
| 7 | T1 | `UPDATE accounts SET balance = balance - 30 WHERE id = 1;` | |
| 8 | T1 | `COMMIT;` | |
| 9 | T2 | `UPDATE accounts SET balance = balance - 50 WHERE id = 1;` | |
| 9b | T2 | `SELECT balance FROM accounts WHERE id = 1;` | **20**: a value T2 never saw in its snapshot |
| 10 | T2 | `COMMIT;` | |
| 11 | O | `SELECT balance FROM accounts WHERE id = 1;` | **20**: both withdrawals applied |

- **Form that loses the update:** Run A: `UPDATE accounts SET balance = 70 WHERE id = 1;`
- **Form that doesn't:** Run B: `UPDATE accounts SET balance = balance - 30 WHERE id = 1;`
- **Reproducible every time? Under what exact conditions?**
  Every time, on the default configuration (InnoDB, REPEATABLE READ). No race is needed, because I control the order by hand. The condition is: **both transactions read before either writes, and the write uses a value computed from that read** (Run A). Run B avoids it because the database computes the new balance from the **current committed row** at the moment of the write, not from T2's snapshot.

**Why Run B works even at Repeatable Read:** InnoDB has two kinds of read.

| Read type | Used by | Reads from |
|---|---|---|
| Snapshot read ("consistent nonlocking read") | Plain `SELECT` | The transaction's snapshot |
| Current read ("locking read") | `UPDATE`, `DELETE`, `SELECT … FOR UPDATE / FOR SHARE` | **The latest committed version**, and locks it |

Mnemonic: **`SELECT` looks at the photo; `UPDATE` touches the real thing.** Step 9b shows 20 because T2 now sees its own new version, which was built on T1's committed 70.

---

## E5 — Same steps, Postgres

**Service:** pg16.

### Run A at Repeatable Read

| # | Terminal | Run | Result |
|---|---|---|---|
| 1 | T1 | `SHOW transaction_isolation;` | `read committed` (the Postgres default), so set the level in step 3 |
| 2 | T2 | same | |
| 3 | T1 | `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ;` | |
| 4 | T1 | `SELECT balance FROM accounts WHERE id = 1;` | 100 |
| 5 | T2 | `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ;` | |
| 6 | T2 | `SELECT balance FROM accounts WHERE id = 1;` | 100 |
| 7 | T1 | `UPDATE accounts SET balance = 70 WHERE id = 1;` | |
| 8 | T1 | `COMMIT;` | |
| 9 | T2 | `UPDATE accounts SET balance = 50 WHERE id = 1;` | `ERROR: could not serialize access due to concurrent update` |
| 10 | T2 | `COMMIT;` | `ROLLBACK` (the transaction was already aborted) |
| 11 | O | `SELECT balance FROM accounts WHERE id = 1;` | **70** |

### Run B at Repeatable Read

Reset to 100. Repeat steps 1–8, then:

| # | Terminal | Run | Result |
|---|---|---|---|
| 9 | T2 | `UPDATE accounts SET balance = balance - 50 WHERE id = 1;` | `ERROR: could not serialize access due to concurrent update` |
| 10 | T2 | `COMMIT;` | `ROLLBACK` |
| 11 | O | `SELECT balance FROM accounts WHERE id = 1;` | **70** |

### Runs A and B at Read Committed

Same timelines, with steps 3 and 5 as `BEGIN;` (read committed is the default). No error in either run.

| Run | Final balance |
|---|---|
| Run A (literal) | **50**: lost update, like MySQL RR |
| Run B (`balance - x`) | **20**: both applied, like MySQL RR |

### Conclusions
- **Reproducible every time? Under what exact conditions?** At Repeatable Read, Run A and Run B **both** fail with the same error whenever T2 tries to update a **row** (not just a column) that T1 changed and committed after T2's snapshot was taken. Postgres checks **which version of the row** T2 is about to change before it ever looks at the `SET` expression, so the form of the write doesn't matter. This is "first updater wins".
- **What the app must do:** catch SQLSTATE `40001` (serialization_failure), roll back, and **re-run the whole transaction** from `BEGIN`.
- **Postgres Read Committed handles writes like MySQL Repeatable Read:** it follows the row to its newest committed version and re-applies the `WHERE` and `SET` there.

| | Reads within a transaction | Writes to a row changed by a later commit |
|---|---|---|
| Postgres RC | Fresh each statement | Applied to the newest version |
| Postgres RR | One snapshot | **Refused** (40001) |
| MySQL RR | One snapshot | Applied to the newest version |

**MySQL RR = Postgres RR's reads + Postgres RC's writes.** That combination is why MySQL can silently lose an update: it decides from the snapshot but writes to the current row.

---

## E6 — Make read committed safe

**Scenario:** balance 100. T1 withdraws 70, T2 withdraws 50. Rule: the balance must never go negative. The correct outcome is one success, one refusal.
**Level:** READ COMMITTED in both databases.
**Services:** pg16, my84.

---

### Fix 1 — Check inside the write (conditional UPDATE)

```sql
UPDATE accounts SET balance = balance - 70 WHERE id = 1 AND balance >= 70;  -- T1
UPDATE accounts SET balance = balance - 50 WHERE id = 1 AND balance >= 50;  -- T2
```

| Step | T1 | T2 | Result |
|---|---|---|---|
| 1 | `BEGIN;` conditional UPDATE (no commit) | | `UPDATE 1`, T1 now holds the row lock |
| 2 | | `BEGIN;` conditional UPDATE | **Blocks**: waits for T1's row lock |
| 3 | `COMMIT;` | | Balance = 30 |
| 4 | | (unblocks) | **`UPDATE 0`**: nothing changed |

**What happened:** T2 waited for T1, then re-checked its `WHERE` against the **newest committed version** (30). `30 >= 50` is false, so no row matched.
**Same in MySQL:** yes.
**Why it works:** the check and the write happen in one statement, against the current row, while holding the row lock. There's no gap between deciding and writing.
**What the app must do:** read the rows-affected count. `0` = refused (insufficient funds); `1` = success.

---

### Fix 2 — Lock the row before deciding (`SELECT … FOR UPDATE`)

| Step | T1 | T2 | Result |
|---|---|---|---|
| 1 | `BEGIN;` `SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;` | | Returns 100; T1 holds the row lock |
| 2 | | `BEGIN;` `SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;` | **Blocks** |
| 3 | (O inspects locks) | | See below |
| 4 | `UPDATE accounts SET balance = balance - 70 WHERE id = 1;` `COMMIT;` | | Balance = 30; T2 unblocks |
| 5 | | (unblocked) | `SELECT` returns **30**, the latest committed value, not 100 |
| 6 | | Check `30 >= 50` fails → no write, `COMMIT;` | Balance stays 30 |

**What O saw in Postgres while T2 was blocked:**

```
  pid  |        state        | wait_event_type |  wait_event   | pg_blocking_pids
-------+---------------------+-----------------+---------------+------------------
  9919 | active              | Lock            | transactionid | {4947}   ← T2, waiting
  4947 | idle in transaction | Client          | ClientRead    | {}       ← T1, holding the lock
```

After T1 committed: 9919 became `idle in transaction`, with `pg_blocking_pids = {}`. Once T2 committed, it dropped out of the list.

**Decoding it:**
- T2 waits on a **`transactionid`** lock, not a row lock. Postgres stores row locks in the row itself (in `t_xmax`, see E3), not in a lock table. So a waiter waits for **the locking transaction to finish**, which is T1's transaction ID.
- T1 shows `idle in transaction` / `ClientRead`: it's holding a lock while **doing nothing**, just waiting for the client to send the next command. In production this is the classic shape of a lock incident: a blocker that's idle, not busy.

**What O saw in MySQL while T2 was blocked:**

```
| ENGINE_TRANSACTION_ID | LOCK_TYPE | LOCK_MODE     | LOCK_STATUS | LOCK_DATA |
|                  2377 | TABLE     | IX            | GRANTED     | NULL      |  ← T1 intention lock
|                  2378 | TABLE     | IX            | GRANTED     | NULL      |  ← T2 intention lock
|                  2377 | RECORD    | X,REC_NOT_GAP | GRANTED     | 1         |  ← T1 owns row id=1
|                  2378 | RECORD    | X,REC_NOT_GAP | WAITING     | 1         |  ← T2 waits for row id=1
```

`sys.innodb_lock_waits`: waiting_trx 2378 (pid 1055), blocking_trx 2377 (pid 1050), **`blocking_query: NULL`**, and ready-made `KILL QUERY 1050` / `KILL 1050` commands.

**Decoding it:**
- **`IX`** (table level): an intention lock that says "I'm about to lock rows in this table". It doesn't block other row lockers.
- **`X,REC_NOT_GAP`**: an exclusive lock on **index record 1 only** (the primary key), without locking the gap around it.
- **`LOCK_DATA = 1`**: the primary-key value that's locked.
- **`blocking_query: NULL`**: the same pattern as Postgres. The blocker is idle, holding a lock with no statement running.
- Unlike Postgres, MySQL **does** keep row locks in a lock table you can query (`data_locks`).

---

### Timeouts and what happens to the transaction (big difference)

| | Postgres | MySQL (InnoDB) |
|---|---|---|
| How long a lock wait lasts by default | **Forever.** `lock_timeout` defaults to 0 (off) | **50 seconds.** `innodb_lock_wait_timeout` |
| Error when the wait gives up | `canceling statement due to lock timeout` (only if `lock_timeout` is set) | `ERROR 1205: Lock wait timeout exceeded; try restarting transaction` |
| What's rolled back | **The whole transaction.** After any error: "current transaction is aborted, commands ignored until end of transaction block" (seen in E3) | **Only the failed statement** (with the default `innodb_rollback_on_timeout = OFF`). The transaction stays open and **keeps any locks it already has** |
| Related settings | `statement_timeout`, `idle_in_transaction_session_timeout`, `deadlock_timeout` (when to *check* for deadlocks, not a give-up timer) | `innodb_rollback_on_timeout`; a **deadlock** (unlike a timeout) rolls back the whole transaction |

**My observations:**
1. MySQL timed out T2 twice before T1 committed. Postgres would have waited indefinitely.
2. After `ERROR 1205`, T2 was still inside its transaction. I re-ran the `SELECT … FOR UPDATE` in the same transaction and it succeeded once T1 committed.

**Why it matters for code:** in MySQL, catching a 1205 and carrying on inside the same transaction is possible but risky, because earlier statements in it still stand. The safe pattern in both databases is **roll back and retry the whole transaction**, the same as the 40001 retry from E5.

> **Extra Note:** My personal observation of a timeout not causing a rollback in MySQL is very important. It means that even though an error occurred that would abort the transaction in Postgres, the transaction stays alive and the earlier statements that succeeded still stand. This is a risky situation. Ideally, we should roll back the entire transaction manually in application code, rather than rely on the `innodb_rollback_on_timeout` setting, for these reasons:
> 1. It only covers lock-wait timeouts. Other errors, such as a duplicate key, still roll back only the failed statement.
> 2. It can't be changed on a running server. It's a startup option, set in the config file or on the command line.
> 3. It can make things worse if the app ignores the error. Once the transaction is silently gone, the app's next statements run outside any transaction, each one committing on its own. A withdrawal could then be half applied: the debit committed, the ledger entry not.

---

### Fix 3 — Version column (not run)

Skipped on purpose: it needs a schema change, and the mechanism matches Fix 1.
- Same shape as Fix 1, but the `WHERE` checks `version = <what I read>` instead of the business rule.
- Fix 1 asks: **"is the rule still true?"** Fix 3 asks: **"has anyone changed this row since I read it?"**
- There's no lock between the read and the write, so the loser doesn't wait. It gets `0 rows` and must **re-read and retry**.
- It needs no explicit transaction, because a single `UPDATE` is atomic on its own.

---

### Summary

| Fix | Does T2 wait? | Where does the check happen? | What does the loser see? | Does the loser need to retry? |
|---|---|---|---|---|
| Baseline (check in app, `balance - x`) | Only at its UPDATE, if T1 hasn't committed | In the app, on a stale read | Nothing, so both "succeed" | — (the bug: overdraft) |
| 1. Conditional UPDATE | Yes, at its UPDATE | In the database, on the current row | `0 rows affected` | No: 0 rows is a valid answer ("refused") |
| 2. `FOR UPDATE` | Yes, at its SELECT | In the app, but on a locked, current value | The new value (30) after T1 commits | No, it just decides again on fresh data |
| 3. Version column | No | In the database, on the version | `0 rows affected` | **Yes**: re-read, re-decide, retry |

**Which fix I'd use in Concile, and when I'd pick another:**

-

**Production takeaways:**
- A lock incident usually looks like: one **active** waiter blocked by one **idle** session holding a lock.
- Postgres: `pg_stat_activity` + `pg_blocking_pids()`. MySQL: `sys.innodb_lock_waits` (comes with kill commands).
- Set limits: Postgres `lock_timeout` and `idle_in_transaction_session_timeout`; MySQL `innodb_lock_wait_timeout` (and decide on `innodb_rollback_on_timeout`).

---

## E7 — Write skew (the on-call doctors)

**Scenario:** Alice and Bob are both on call. The rule is **at least one doctor must stay on call**. Both try to go off call at the same moment, and each one checks how many doctors are on call before leaving.
**Services:** pg16, my84.

**Why this case is special:** the rule depends on **two rows**, but each transaction only **writes one** of them. Alice changes only her row, and Bob changes only his. Neither write touches the other's row, so neither database sees an ordinary row conflict.

**Setup (Postgres; in MySQL use `VARCHAR(20)` and `BOOLEAN`):**

```sql
CREATE TABLE doctors (name text PRIMARY KEY, on_call boolean NOT NULL);
INSERT INTO doctors (name, on_call) VALUES ('alice', true), ('bob', true);
-- reset before each run:
UPDATE doctors SET on_call = true;
```

**The timeline used for every run:**

| Step | Terminal | SQL |
|---|---|---|
| 1 | T1 (Alice) | Start the transaction at the run's isolation level |
| 2 | T1 | `SELECT count(*) FROM doctors WHERE on_call = true;` → 2 |
| 3 | T2 (Bob) | Start the transaction at the run's isolation level |
| 4 | T2 | `SELECT count(*) FROM doctors WHERE on_call = true;` → 2 |
| 5 | T1 | `UPDATE doctors SET on_call = false WHERE name = 'alice';` |
| 6 | T2 | `UPDATE doctors SET on_call = false WHERE name = 'bob';` |
| 7 | T1 | `COMMIT;` |
| 8 | T2 | `COMMIT;` |
| 9 | O | `SELECT * FROM doctors;` |

Starting the transaction: Postgres `BEGIN ISOLATION LEVEL <level>;` · MySQL `SET SESSION TRANSACTION ISOLATION LEVEL <level>;` then `START TRANSACTION;`

At steps 2 and 4, both doctors see a count of 2 and conclude "someone else is on call, so I can leave".

---

### Results

| Run | Step that hung | Error (step and message) | Doctors on call at the end |
|---|---|---|---|
| P1 Postgres, read committed | None | None | **0**: rule broken |
| P2 Postgres, repeatable read | None | None | **0**: rule broken |
| P3 Postgres, serializable | None | Step 8 (Bob's `COMMIT`): `could not serialize access due to read/write dependencies among transactions` · DETAIL: `Reason code: Canceled on identification as a pivot, during commit attempt` | **1** (Bob): rule held |
| M1 MySQL, read committed | None | None | **0**: rule broken |
| M2 MySQL, repeatable read | None | None | **0**: rule broken |
| M3 MySQL, serializable | **Step 5** (Alice's UPDATE) | Step 6 (Bob's UPDATE): `ERROR 1213 (40001): Deadlock found when trying to get lock; try restarting transaction` | **1**: rule held |
| Fix: Postgres, read committed + `FOR UPDATE` | Step 4 (Bob's locking SELECT) | None | **1**: rule held |
| Fix: MySQL, read committed + `FOR UPDATE` | Step 4 | None | **1**: rule held |

---

### How Postgres serializable stopped it (P3): watch, then abort

- **Nothing waited.** Both transactions ran every step freely.
- While they ran, Postgres kept a record of **what each transaction read** and **what each one wrote**. The read records show up in `pg_locks` as `SIReadLock`. Despite the name, they **block nobody**. They're bookkeeping notes, not locks in the usual sense.
- At commit time Postgres compared the notes. Alice read rows that Bob then changed, and Bob read rows that Alice then changed. No one-at-a-time order of the two transactions could produce that result, so Postgres **aborted one of them**. "Pivot" in the error message refers to the transaction in the middle of that read/write chain.
- **Correction to my first run:** the error came at a **COMMIT** (the message says "during commit attempt"), not at the UPDATE in step 6. When I ran `COMMIT;` again, Postgres replied `WARNING: there is no transaction in progress`, because the failed commit had **already rolled the whole transaction back**.
- **What "retry" really means:** start again from `BEGIN` and redo every step, including the `count(*)` check. On a fresh snapshot the count would be 1, so Bob's app would refuse to let him leave.

### How MySQL serializable stopped it (M3): lock, then wait

- Under SERIALIZABLE, MySQL quietly turns every plain `SELECT` inside a transaction into a **locking read with shared locks**, as if I had written `SELECT … FOR SHARE`.
- **What the lock table showed while step 5 hung:**
  - Both transactions held **`S` (shared) locks** on `'alice'`, `'bob'` and a `supremum pseudo-record`.
    - `S` without `REC_NOT_GAP` is a **next-key lock**: it locks the row *and* the empty space (gap) just before it in the index.
    - The **supremum pseudo-record** is an invisible "end of index" marker. Locking it locks the gap after the last row, so **nobody can insert a new on-call doctor** while the count is being relied on.
  - Alice's transaction (ID 1838) asked for an **`X` (exclusive) lock** on `'alice'` to update her row, and was **WAITING**, because Bob's transaction held a shared lock on that row.
  - Bob's huge transaction ID (562948052525056) means it had only read so far and had no real transaction ID yet (same as in E3).
- **Run 1: deadlock.** At step 6, Bob needed an exclusive lock on `'bob'`, but Alice held a shared lock on it. Each was now waiting for the other. MySQL detected the **deadlock** immediately, rolled back **Bob's whole transaction** (error 1213), and Alice's UPDATE went through.
- **Run 2: timeout.** I didn't run step 6, so Alice simply waited until `innodb_lock_wait_timeout` ran out. MySQL undid **only the failed statement**: the `WAITING` entry disappeared, but Alice's shared locks stayed, as the second lock table showed. Her transaction was still open. That's the E6 lesson again: **after any error inside a money transaction, roll back and restart the whole transaction.**
- **Useful detail:** MySQL's deadlock error and Postgres's serialization error both carry **SQLSTATE `40001`**, so one retry handler in the application can cover both databases.

### The fix at read committed: lock everything the decision depends on

| Step | Terminal | SQL |
|---|---|---|
| 1 | T1 | `BEGIN;` (MySQL: set READ COMMITTED, then `START TRANSACTION;`) |
| 2 | T1 | `SELECT name FROM doctors WHERE on_call = true FOR UPDATE;` → 2 rows |
| 3 | T2 | Same as step 1 |
| 4 | T2 | `SELECT name FROM doctors WHERE on_call = true FOR UPDATE;` → **blocks** |
| 5 | T1 | `UPDATE doctors SET on_call = false WHERE name = 'alice';` |
| 6 | T1 | `COMMIT;` |
| 7 | T2 | Step 4 unblocks → **1 row** (bob) |
| 8 | T2 | Only 1 doctor left, so Bob can't leave: `ROLLBACK;` |
| 9 | O | `SELECT * FROM doctors;` → Bob still on call |

- The `FOR UPDATE` query locks **every row the decision is based on**, not only the row about to be changed.
- Postgres doesn't allow `FOR UPDATE` together with `count(*)`, so select the rows and count them in the application.
- **The pattern for the app:** inside the transaction, lock the rows and count them. If there are fewer than the rule needs, `ROLLBACK` and send the client a clear message. Otherwise, make the change and `COMMIT`.

---

### How far serializable reaches

**It protects what a query *examines*, not just what it *matches*.** To answer `WHERE on_call = true`, the database first has to find those rows. Whatever it reads along the way is what gets protected. That depends on **how** it finds them: through an index, or by reading the whole table.

It is **not** a gate on the whole database, and not automatically on the whole table. It covers only the rows each transaction reads and writes, in whichever tables those are. Transactions working on unrelated data don't interact at all.

**Example: 5 doctors, where rows 2 and 4 are on call and rows 1, 3 and 5 are not.**

**MySQL (locks and waits):**
- **With an index on `on_call`:** MySQL locks **index entries**, not physical positions in the table, so it doesn't matter that rows 2 and 4 are scattered. The index stores entries in sorted order, roughly:

  ```
  (false,1) (false,3) (false,5) | (true,2) (true,4) | end-of-index
  ```

  The query jumps straight to the `true` section. It locks **rows 2 and 4** plus the gaps around that section (so nobody can insert a new on-call doctor). Rows 1, 3 and 5 stay unlocked.
- **Without an index:** the only way to find the `true` rows is to read all five. Under SERIALIZABLE, MySQL **keeps a lock on every row it read**, matching or not. So all five rows and the gaps between them get locked, which is effectively the whole table. That's what happened in M3: there was no index, so every row was locked. It only looked like "just the matching rows" because both rows matched.

**Postgres (watches and aborts):**
- Postgres follows the same rule: it records what the query read.

  | How the query found the rows | What Postgres records |
  |---|---|
  | Through an index | The specific rows it read, plus the index pages covering the range it searched (so a new matching row can't slip in unnoticed) |
  | By reading the whole table | The **whole table**, because the query really did read all of it |
  | So many row records on one page or table that tracking each one costs too much memory | Merged into one record for the page or the table |

- So the table-level record in my P3 run **isn't a different rule**. My query had no index, so it read the whole table, and Postgres recorded exactly that.
- **These records never block anyone.** A table-level record only makes conflict detection less precise. Any serializable transaction that writes *anything* in `doctors`, even an unrelated doctor's row, now counts as a possible conflict. The result is **more unnecessary aborts and retries**, not waiting.

**The lesson:** an index does more than speed up reads. Under serializable it also **shrinks how much data a query examines**, and that decides how many other transactions it can collide with:
- **In MySQL:** fewer locked rows and gaps, so less waiting and fewer deadlocks.
- **In Postgres:** narrower read records, so fewer unnecessary aborts.

---

### My conclusions

1. **Steps 1–6 aren't wrong SQL. They're unprotected.** The intent ("only leave if someone else stays on call") lives in the application. Read committed and repeatable read don't protect a decision that depends on rows the transaction never writes.
2. **Serializable protects that intent without changing the queries.** It's a strong fix when the rule is hard to express in SQL. The cost is retries in Postgres, or waiting and deadlocks in MySQL.
3. **My default as the application developer:** structure the queries so the database enforces the rule (conditional updates, locking the rows the decision depends on, constraints). Save serializable for the specific transactions where that isn't practical.
4. **When I do use serializable:** index the columns in the `WHERE`, keep transactions short, and always wrap them in a retry loop that catches SQLSTATE `40001` and restarts from `BEGIN`.

---

### Optional follow-up: see the index effect

**Setup (in O, on both databases):**

```sql
INSERT INTO doctors (name, on_call) VALUES ('carol', false), ('dave', false), ('erin', false);
UPDATE doctors SET on_call = false WHERE name IN ('alice', 'carol', 'erin');
UPDATE doctors SET on_call = true  WHERE name IN ('bob', 'dave');
```

**Run 1, no index:** in T1, at SERIALIZABLE, run `SELECT count(*) FROM doctors WHERE on_call = true;` and leave the transaction open. In O, run the E7 lock query (`performance_schema.data_locks` for MySQL; `pg_locks WHERE mode = 'SIReadLock'` for Postgres). Note which names appear.

**Run 2, with an index:** commit T1, then in O:

```sql
CREATE INDEX doctors_on_call ON doctors (on_call);
```

Repeat Run 1, forcing the tiny table to use the index:
- **Postgres:** run `SET enable_seqscan = off;` before the `SELECT`
- **MySQL:** `SELECT count(*) FROM doctors FORCE INDEX (doctors_on_call) WHERE on_call = true;`

| | Names locked or recorded in Run 1 | Names locked or recorded in Run 2 |
|---|---|---|
| Postgres | | |
| MySQL | | |

---

**Next:** E7b, the phantom version. A daily withdrawal limit computed with `SUM` over a ledger table, protected against two concurrent `INSERT`s.

---

## E8 — The cost of a suspended transaction

Skipped here. Moved to the production lab as **Game day 5**: leave a transaction open under k6 load, alert on the oldest open transaction's age and on dead rows, find and kill the blocker, then set the timeout and write the postmortem.

- Setting that kills idle transactions (Postgres): `idle_in_transaction_session_timeout`
- Equivalent in MySQL (if any): no direct equivalent for "idle inside a transaction"; `wait_timeout` closes idle connections. To verify in the lab.

## E9 — Go automation (optional)

Skipped for now. Planned as the Concile retry-loop test (Phase 3).

---

## Version comparison grid

Fill with what you saw: ✅ prevented · ❌ happened · ⚠️ error/abort (prevented by aborting) · ⏳ blocked · — not run

| Scenario | pg16 RC | pg16 RR | pg16 SER | pg19 RC | pg19 RR | pg19 SER | my84 RC | my84 RR | my84 SER | my97 RC | my97 RR | my97 SER |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Non-repeatable read (E1) | ❌ | ✅ | — | ❌ | ✅ | — | ❌ | ✅ | — | — | — | — |
| Lost update, literal write (E4/E5) | ❌ | ⚠️ | — | — | — | — | — | ❌ | — | — | — | — |
| Lost update, `balance - x` (E4/E5) | ✅ | ⚠️ | — | — | — | — | — | ✅ | — | — | — | — |
| Write skew (E7) | ❌ | ❌ | ⚠️ | — | — | — | ❌ | ❌ | ⏳⚠️ | — | — | — |

Did versions of the same vendor ever differ? Only E1 was run on both Postgres versions, and it behaved identically. The other experiments still need runs on pg19 and my97.

---

## Confusion log

Write down every moment something didn't match your model, before you resolve it.

- **When the snapshot starts:** in both Postgres and MySQL, the Repeatable Read snapshot is only taken at the first statement that isn't a transaction-control command. So if T1 runs `BEGIN`, and T2 then updates the row and commits, T1's first `SELECT` will see T2's committed value. That's a small but real gap in what Repeatable Read gives.
  - **Postgres:** run any statement straight after `BEGIN` (`SELECT 1;` works) to take the snapshot immediately.
  - **MySQL:** use `START TRANSACTION WITH CONSISTENT SNAPSHOT;`, which takes the snapshot at the start of the transaction itself.
- **"Non-repeatable read" vs "repeatable read":** I kept pairing "non-repeatable" with read committed as if it were another name for the level. It's the name of the problem read committed still allows; "repeatable read" is named after the fix. Test: *"If I read the same row twice in one transaction, can I get two different answers?"* Yes → read committed. No → snapshot.
- **Why `balance - x` works at MySQL Repeatable Read:** I expected it to use the snapshot like every other read. It doesn't: `UPDATE` does a current read of the latest committed row.
- **Why Postgres RR failed both Run A and Run B:** the check is on the row version, before the `SET` is evaluated.

---

## In my own words (fill at the end)

- **Read committed:** Every step in a transaction reads data that has been persisted. But this is not a safe bet to make because the future decisions made based on the value read can produce catastropic results, therefore it requires careful handling. It is the default level for Postgres
- **Snapshot(RR):** Every transaction takes a picture and holds onto to the picture they have throughout the lifetime of that transaction. This level is the default in MySQL but due to its nature, if not properly handled, it leads to lost update situations or last write win
- **Serializable:** The Oga of them all. When you want to write to different rows where you depend on result of the other to make decision, this would be of help. A transaction started at this level takes a lock on all the rows the matches the search criteria. This can be a performance bottleneck especially when the `WHERE` condition does not have an `index`. With no index, It means that serializable takes a lock on all records in that table because it will perform a full table scan
- MVCC:
- What I'd change in Concile:

---

## Write-up outline

**Working title options**
1. *Your database can lose money at its default settings: isolation levels, tested in Postgres and MySQL*
2. *Repeatable Read doesn't mean what you think: a hands-on comparison of Postgres and MySQL*
3. *I read DDIA chapter 7 and got more confused, so I broke two databases on purpose*

**Audience:** backend engineers who use transactions every day but have never watched isolation levels behave side by side.
**Target length:** about 2,500 words, with 4–5 timelines and 2 tables.

### 1. Hook: the bug that needs no race condition
- Two withdrawals, one balance, MySQL defaults: one withdrawal disappears, every time, with no error.
- One line on why it matters: this is how money goes missing in code that "uses transactions".

### 2. Why the names confuse everyone
- My own confusion (the inverted labels in my DDIA notes).
- Levels are guarantees; "non-repeatable read" is a problem, not a level.
- The one-question test: can I read the same row twice and get two answers?

### 3. The framework: when is the picture taken?
- Read committed: a fresh snapshot per **statement**.
- Snapshot / repeatable read: one snapshot per **transaction**.
- Serializable: as if transactions ran one at a time.
- Surprise from E2: the snapshot starts at the first query, not at `BEGIN` (and how to change that).

### 4. The setup
- Docker, pg16/pg19 and MySQL 8.4/9.7, two terminals, run statement by statement (one short paragraph; the DBeaver shared-connection trap as a tip).

### 5. Experiment 1: the lost update (E4 + E5)
- Run A vs Run B timelines.
- "`SELECT` looks at the photo; `UPDATE` touches the real thing."
- Postgres RR refuses both with 40001 ("first updater wins"); Postgres RC behaves like MySQL RR.
- The three-row table: MySQL RR = Postgres RR reads + Postgres RC writes.

### 6. Experiment 2: making read committed safe (E6)
- Conditional update, `FOR UPDATE`, version column: the summary table.
- What a lock incident looks like (idle blocker), and how each database shows it.
- Timeouts: Postgres aborts the transaction; MySQL keeps it alive. Why the app must roll back.

### 7. Experiment 3: write skew, where row locks aren't enough (E7)
- The on-call doctors; RC and RR both break the rule.
- Postgres serializable watches and aborts; MySQL serializable locks and deadlocks.
- Serializable protects what a query examines, so indexes decide the blast radius.

### 8. What I'd do in code that moves money
- A short decision guide: single-row rule → conditional update; rule over a few known rows → lock them; rule over a set or a range → constraint, a row to lock, or serializable.
- Always: one retry handler for SQLSTATE `40001`, restarting from `BEGIN`.
- What I'm changing in Concile.

### 9. Close
- What surprised me most; what's next (E7b: phantoms in an append-only ledger).
- Link to the repo with the compose file and notes.

**Cut from this article (possible follow-up posts):**
- MVCC internals with `pageinspect` (E3): `xmin`/`xmax`, dead versions, snapshots.
- The cost of a long-open transaction (E8): bloat, undo history, VACUUM.
- Phantoms and daily limits in a ledger (E7b).