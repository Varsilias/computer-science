# Isolation Lab

Watch read committed, snapshot and serializable behave differently in Postgres and MySQL, by hand, in two terminals.

**Rules**
- Write every SQL line and config file yourself. No AI-written SQL.
- Before each experiment, write your prediction in `NOTES.md`. Then run it.
- Hints are folded. Open one only after you've been stuck for 15 minutes.
- Don't read the Hermitage results until you've finished (link at the bottom).

---

## Matrix

| Service | Image | Why |
|---|---|---|
| pg16 | `postgres:16` | Widely deployed |
| pg19 | `postgres:19` | Current major (Nov 2026) |
| my84 | `mysql:8.4` | Widely deployed LTS |
| my97 | `mysql:9.7` | Newest LTS |

Check the exact tags on Docker Hub before you pull. MySQL moved to calendar versions after 9.7 (26.7, 26.10 are Innovation releases); stick to the LTS lines.

**Prediction to make now:** will any of these behaviours differ between versions of the same vendor?

---

## Setup (your job)

Build it so these are true:

- [ ] One `compose.yaml` runs all four services, each on its own host port.
- [ ] Each database has one table: `accounts (id, owner, balance)`, seeded with two rows.
- [ ] You can open **two** client sessions to the same database and tell them apart at a glance.
- [ ] A one-line command resets the seed data to its starting state. You'll run it before every experiment.

<details><summary>Hints</summary>

- Both images run any `.sql` file mounted into `/docker-entrypoint-initdb.d/` on first start.
- Open a client with `docker compose exec <service> psql …` or `… mysql …`.
- Label your sessions: `\set PROMPT1 'T1 %/=# '` in psql, `prompt T1> ` in mysql.
- Set the level per session. Postgres: `BEGIN ISOLATION LEVEL …;`. MySQL: `SET SESSION TRANSACTION ISOLATION LEVEL …;` then `START TRANSACTION;`.
- Check what you actually got: `SHOW transaction_isolation;` (Postgres), `SELECT @@transaction_isolation;` (MySQL).
</details>

**"Suspending" a transaction:** run `BEGIN`, do some reads, then stop typing in that terminal. The transaction stays open until you `COMMIT` or `ROLLBACK`. That's your pause button.

---

## Experiments

Run each on all four services unless it says otherwise. Record every step in `NOTES.md` as a timeline table.

### E1 — Two reads, two answers
**Question:** at read committed, can T1 read the same row twice and get different values?
**Do:** T1 reads a balance, T2 changes it and commits, T1 reads again. Repeat at snapshot / repeatable read.
**Done when:** you can show the difference between the two levels in one timeline each.

### E2 — When is the picture taken?
**Question:** does the snapshot start at `BEGIN`, or at the first query?
**Do:** design an interleaving that tells the two apart. Hint: what happens if T2 commits *between* T1's `BEGIN` and T1's first `SELECT`?
**Done when:** you know the answer for each vendor, and you've found the MySQL statement that changes it.

<details><summary>Hint</summary>

Look up `START TRANSACTION WITH CONSISTENT SNAPSHOT` in the MySQL manual.
</details>

### E3 — Look at the snapshots
**Question:** with two open transactions, what does each one's snapshot actually contain?
**Do:** leave T1 and T2 open at snapshot isolation, make changes, and inspect from a third session.
**Done when:** you can say which row versions exist, and which one each transaction can see.

<details><summary>Where to look — Postgres</summary>

- `pg_current_snapshot()` and `pg_current_xact_id_if_assigned()` inside each transaction
- Hidden columns on every row: `xmin`, `xmax`, `ctid`
- `pg_stat_activity` → `state`, `backend_xid`, `backend_xmin`
- The `pageinspect` extension → `heap_page_items(get_raw_page('accounts', 0))` shows the row versions you can't `SELECT`
</details>

<details><summary>Where to look — MySQL</summary>

- `information_schema.INNODB_TRX`
- `SHOW ENGINE INNODB STATUS\G` → the TRANSACTIONS section, especially the "read view" line per transaction
- Old row versions live in the undo log. You can't select them; think about what that means for what you *can* observe.
</details>

### E4 — The MySQL lost update
**Question:** can two concurrent withdrawals at MySQL's default level leave a balance that ignores one of them?
**Do:** both sessions read the balance, both compute a new balance, both write and commit.
**Then:** run it again with the write expressed differently. One form loses the update; one doesn't. Find both, and explain why.
**Done when:** you can make it lose an update every single time, on demand.

<details><summary>Hint</summary>

Compare `SET balance = 70` with `SET balance = balance - 30`. Then, after the second form, have T1 `SELECT` the balance again. Is the number one it ever "saw"?
</details>

### E5 — Same steps, Postgres
**Question:** what does Postgres do with exactly the E4 interleaving at repeatable read? At read committed?
**Done when:** you have the exact error text (if any) and know what your application would have to do about it.

### E6 — Make read committed safe
**Question:** can you stop E4's lost update at read committed, in both databases, without changing the isolation level?
**Do:** try three fixes: a single conditional `UPDATE`, `SELECT … FOR UPDATE`, and a version column.
**Watch:** while T1 holds a row lock, what does T2 do? Find where the lock is visible.
**Done when:** all three fixes hold up against the E4 interleaving.

<details><summary>Where locks show up</summary>

Postgres: `pg_locks` joined to `pg_stat_activity`. MySQL: `performance_schema.data_locks` and `data_lock_waits`.
</details>

### E7 — Write skew (the on-call doctors)
**Question:** two transactions each read "how many are on call?", then each take a *different* person off call. Does each level catch it?
**Do:** set up a `doctors` table (or reuse `accounts` with a rule like "total balance must stay ≥ 0"). Run it at read committed, snapshot, then serializable.
**Done when:** you can explain *how* each vendor's serializable stops it. The two mechanisms are very different.

### E8 — The cost of a suspended transaction (production bonus)
**Question:** what happens to the database while T1 sits open for an hour?
**Do:** leave T1 open at snapshot isolation. In T2, update the same row many times. Then try to clean up.
**Done when:** you can show the cleanup being blocked, and name the setting each vendor offers to kill idle transactions.

<details><summary>Where to look</summary>

Postgres: `pg_stat_user_tables.n_dead_tup`, `VACUUM VERBOSE accounts;`. MySQL: "History list length" in `SHOW ENGINE INNODB STATUS`.
</details>

### E9 — Automate E4 in Go (optional, links to Concile)
Turn E4 into a Go test: two goroutines, a barrier so both read before either writes, and an assertion on the final balance. Run it against all four services. This is the bridge from "I saw it" to "my code can't do it".

---

## Finish

- [ ] Fill in the version comparison grid in `NOTES.md`.
- [ ] Only now, compare with Hermitage: https://github.com/ept/hermitage
- [ ] Write it up (Phase 3 task in the journey file): one timeline per surprise, real error messages, what you'd change in Concile.

**References:** PostgreSQL docs 13.2 "Transaction Isolation"; MySQL manual "Transaction Isolation Levels" and "Consistent Nonlocking Reads"; DDIA Ch. 7.
