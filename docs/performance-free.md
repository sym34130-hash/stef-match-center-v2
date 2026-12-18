# Free runtime performance validation

The HTTP process calls the existing A:H engine through one lazy Worker Thread.
The engine entry, formulas, profile decisions and output contract are unchanged.
There is no per-agency worker pool: one calculation executes at a time, with at
most three waiting jobs and 24 MiB of queued workbook bytes. Imports reserve one
of three slots before the multipart file enters memory. Busy requests receive
HTTP 503 and can be retried; they do not overwrite saved data. Per-agency locks
and revision checks continue to protect writes. No job is retried silently.

The same worker renders PDFs. A PDF requested during a calculation waits in the
bounded queue; HTTP health and navigation are not deliberately queued behind it.
Worker failures reject outstanding jobs instead of silently publishing partial
results. The next request can start a new worker.

Read-only workbook decoding is shared by weak buffer identity during one build.
Pure timestamp conversions use bounded memoization; eviction affects work only.
An unchanged configured base is reused when no extra travel exclusion is added.
No rule for dates, DST, qualification, temperature or score is replaced.

## Reproduction

Run `pnpm test:docker` and
`node scripts/docker-benchmark.mjs --memory=512 --cpus=0.1 --repetitions=3`.
The Docker workflow also profiles the frozen 08962cc reference and candidate on
identical fictional data at the same CPU/RAM limits. Its temporary reference is
instrumented only; the historic engine is not used as a runtime dependency.

The original workload remains for before/after comparison. Additional fixtures
contain exactly 3,000, 6,000, 10,000 and 20,000 operations with distinct group
arrival times. Their expected values come from the frozen reference, not from
rewriting expectations after optimization. All fixtures are fictional.

With `STEF_PERFORMANCE_PROFILE=1`, stdout contains numeric phase measurements,
serialization/storage durations and event-loop histograms. No operator, agency
credential, workbook content or snapshot is logged. Production profiling is off
by default. Nested phase times overlap and must not be added together. Memory
peaks are cumulative cgroup counters, not process RSS or isolated phase peaks.

A successful functional benchmark alone does not certify latency. Examine health
samples throughout imports, snapshot/PDF latency during an unrelated agency's
import, CPU throttling, memory margin, restarts and OOM counters. Render wake-up,
network latency and several days of continuous operation require a later pilot.
No Render deployment is performed by this workflow.

The CI matrix executes the same three 512 MiB campaigns and the 1/2 GiB
diagnostics on independent standard free runners, in parallel. Each image ID
and source commit is recorded; Docker builds may differ in metadata between
runners. No case is removed and every benchmark must succeed.

The source reader uses dense cells and never constructs unused display/HTML
strings. The second reception adapter reuses the already computed zonage
diagnostic on the same rows/period/criteria. French clock formatting is reused.
Snapshot JSON is stored compactly, with identical parsed values; other manual
documents retain their serialization. A missing PDF target triggers a rebuild
only when reparsing the PDF actually recovers a numeric target. Unknown remains
unknown; no target or KPI is invented.

Worker snapshot replies use the existing JSON data contract to avoid cloning a
large object graph across isolates. Binary PDFs retain their binary transport.
The HTTP thread yields an I/O turn after decoding, before the next synchronous
step. Private dynamic JSON has no ETag (its existing explicit revisions and
no-store policy remain authoritative); static asset caching is unchanged.
