# Recommendation research spike

Research scripts only. No serving changes, migrations, writes to production, paid
compute, or model deployment. See `docs/data/recommendation-research-2026-12-11.md`
for findings and evidence limits.

## Run

Use the documented Boardsesh replica tunnel and load the existing credential file
without displaying it. Never substitute the primary URL. The connector requires
the dedicated readonly login, `target_session_attrs=standby`, standby recovery,
and a repeatable-read read-only transaction. It uses one connection, UTC, serial
query execution and 60-second statement timeouts. The serial planner setting
avoids the replica container's small parallel-query shared-memory allocation.

```sh
mkdir -p .boardsesh/research-private
chmod 700 .boardsesh/research-private
set -a
. "$HOME/.config/boardsesh/readonly.env"
set +a
vp exec node --import tsx scripts/recommendation-research/cohorts.ts .boardsesh/research-private/cohorts.json
vp exec node scripts/recommendation-research/replica.mjs scripts/recommendation-research/sql/inventory.sql .boardsesh/research-private/inventory.json
vp exec node --max-old-space-size=8192 scripts/recommendation-research/extract.mjs .boardsesh/research-private/dataset.json
vp exec python3 scripts/recommendation-research/playlists.py --input .boardsesh/research-private/dataset.json --output .boardsesh/research-private/playlists-results.json --baseline-output .boardsesh/research-private/baseline.json
vp exec node --import tsx scripts/recommendation-research/parity.ts .boardsesh/research-private/baseline.json .boardsesh/research-private/parity.json
vp exec python3 scripts/recommendation-research/evaluate.py --input .boardsesh/research-private/dataset.json --output .boardsesh/research-private/temporal.json --max-contexts 100000
vp exec python3 -m unittest discover -s scripts/recommendation-research -p 'test_*.py'
```

The extractor has explicit historical dates for this spike. A new study must
choose completed outcome windows and freeze its protocol before inspecting test
results. A repeated extraction sees today's catalogue and aliases, and cannot
reconstruct a deleted or edited historical row. Preserve the private input when
reproducing these exact results. Input is about 0.9 GB; decoded Python objects
need several GB of memory. Do not commit it. User IDs are replaced by HMACs using
an ephemeral random key; emails, private account-profile fields and comments are never extracted. Public
setter handles are retained privately to measure diversity.
Pseudonyms remain private interaction data, not anonymous public data.

`evaluate.py` ignores current stats/setter/light aggregates completely. Every
historical community-statistics feature comes from an as-of snapshot at most
28 days old. Collaborative histories and personal grades instead come from
timestamp-gated ticks. Training
requires climb, ingestion and update timestamps before the cutoff. Outcomes
require climb/ingestion/update timestamps inside the completed observation
window. Imported histories and native outcomes are separately reported. All
eligible candidates are ranked; no sampled negatives. `--max-contexts` bounds
contexts when needed, but the recorded main run uses all contexts.

The historical comparison is a conditional choice-prediction study. The future
board/layout/angle context is known retrospectively; historical physical size,
sets, availability, visibility, deleted ticks and exposure are not reconstructed.
Unknown current catalogue targets are reported separately. Missing-history
items inside known contexts remain misses in metric denominators. Current
catalogue, alias and edit-survivorship bias remain. It is not an exact replay of
production recommendations or a causal estimate of product benefit.

`playlists.py` preserves current cohort physical rules and variant thresholds.
It recomputes lists; a production job that gets zero candidates keeps an older
materialized playlist, which these recomputed lists do not reproduce. SQL parity
uses a later database snapshot and records that difference. Python tie ordering
and floating-point arithmetic are not PostgreSQL collation/numeric ordering.

## Additional experiments

Export the checked-in shared grade table for `ability.py` and `sessions.py`:

```sh
vp exec node --import tsx --input-type=module <<'NODE'
import { writeFile } from 'node:fs/promises';
import { BOULDER_GRADES } from './packages/board-constants/src/boulder-grade-mapping.ts';
await writeFile('.boardsesh/research-private/grades.json', JSON.stringify(
  BOULDER_GRADES.map(grade => ({
    ...grade,
    v_number: /^V\d+$/.test(grade.v_grade) ? Number(grade.v_grade.slice(1)) : null,
  })),
), { mode: 0o600 });
NODE
vp exec python3 scripts/recommendation-research/ability.py --input .boardsesh/research-private/dataset.json --grades .boardsesh/research-private/grades.json --output .boardsesh/research-private/ability.json
vp exec python3 scripts/recommendation-research/sessions.py --input .boardsesh/research-private/dataset.json --grades .boardsesh/research-private/grades.json --output .boardsesh/research-private/sessions.json
```

Ability models predict the grades people later chose to log, not latent strength.
Session quotas are feasibility scenarios, not a validated training prescription.
Neither experiment uses present-day grades to fill historical feature gaps.
Current-catalogue session composition intentionally uses current grades.

Archive aggregate research outputs in the private [Boardsesh Science evidence directory](https://github.com/boardsesh/boardsesh-science/tree/81e7d9818d4b05438f77ca6278b903980e0ae487/evidence). Keep full extracts,
baseline UUID lists, transient logs and pseudonymous interaction rows in the
ignored private folder. End the temporary tunnel when all replica reads finish.
