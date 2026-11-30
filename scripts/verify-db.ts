/**
 * Post-build verification for a release database (spec 05 §2 step 3). A corrupt or half-built
 * artifact silently breaks every new install, so the data workflow runs this before uploading:
 * re-open the built DB and assert it actually answers, its `meta.schemaVersion` matches the version
 * the shipped extension expects, and the compressed `.zst` matches its own `.sha256` sidecar.
 *
 *   vp exec node scripts/verify-db.ts <db-path> [--zst <path>] [--names]
 *
 * `--names` switches the query assertions to the JMnedict names DB (different schema). `--zst`
 * points at the compressed artifact whose checksum to re-verify (defaults to none). Exits non-zero
 * with a clear message on the first failed check.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_VERSION, SCHEMA_VERSION_KEY } from "../src/shared/schema.ts";

const fail = (message: string): never => {
  console.error(`verify-db: ${message}`);
  process.exit(1);
};

const argv = process.argv.slice(2);
const positional = argv.find((a) => !a.startsWith("--"));
const isNames = argv.includes("--names");
const zstIndex = argv.indexOf("--zst");
const zstPath = zstIndex === -1 ? undefined : argv[zstIndex + 1];

const dbPath =
  positional ?? fail("usage: verify-db.ts <db-path> [--zst <path>] [--names]");
if (!existsSync(dbPath)) fail(`database not found: ${dbPath}`);

// Read-only: this script only asks questions, and a writable open would leave -wal/-shm beside a
// release artifact we are about to upload.
const db = new DatabaseSync(dbPath, { readOnly: true });

// `params` is narrowed to what the driver actually binds (it was `unknown[]` when the driver took
// anything); every call site here passes a string or a number.
const scalar = (sql: string, ...params: Array<string | number>): unknown => {
  const rows: unknown = db.prepare(sql).all(...params);
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const row: unknown = rows[0];
  if (typeof row !== "object" || row === null) return undefined;
  const values = Object.values(row);
  return values.length > 0 ? values[0] : undefined;
};

// 1. Schema version present and matching what the extension expects. The names DB carries no schema
//    version (it is not gated the same way), so this check is word-DB only.
if (!isNames) {
  const stamped = scalar(
    "SELECT value FROM meta WHERE key = ?",
    SCHEMA_VERSION_KEY
  );
  if (stamped === undefined) {
    fail(
      `meta.${SCHEMA_VERSION_KEY} is missing — the build did not stamp the schema version`
    );
  }
  if (Number(stamped) !== SCHEMA_VERSION) {
    fail(
      `meta.${SCHEMA_VERSION_KEY} is ${String(stamped)} but the extension expects ${SCHEMA_VERSION}`
    );
  }
}

// 2. Known queries answer — a build that produced an empty or truncated table would fail here.
if (isNames) {
  const nameCount = Number(scalar("SELECT COUNT(*) AS c FROM name_words"));
  if (!(nameCount > 0)) {
    fail(`names DB has no name_words rows (got ${nameCount})`);
  }
} else {
  const wordCount = Number(scalar("SELECT COUNT(*) AS c FROM words"));
  if (!(wordCount > 0)) fail(`words table is empty (got ${wordCount})`);

  // 食べる (JMdict 1358280) must resolve — a canary that the core word data imported.
  const taberu = Number(
    scalar("SELECT COUNT(*) AS c FROM words WHERE id = '1358280'")
  );
  if (taberu !== 1) fail("canary word 食べる (id 1358280) is missing");

  // 食 must resolve as a kanji — a canary that the kanji pass ran.
  const shoku = Number(
    scalar("SELECT COUNT(*) AS c FROM kanji_characters WHERE literal = '食'")
  );
  if (shoku !== 1) fail("canary kanji 食 is missing");

  // The precomputed tag-pair counts. Without them nothing breaks, which is the danger: every first
  // tag typed is counted live again, up to 2 s each (H-9).
  const pairs = Number(
    scalar("SELECT COUNT(*) AS c FROM classifier_pair_counts")
  );
  if (!(pairs > 0)) fail("classifier_pair_counts is empty");

  // The regional forms (spec 22). 學 is 学 in China and Japan, 學 in Hong Kong and Taiwan, and 學 is
  // Japan's pre-reform form: a pass run on a missing or misread source loses one of these.
  const learn = scalar(
    `SELECT group_concat(f.region || ':' || f.char, ' ' ORDER BY f.region)
       FROM regional_forms f JOIN regional_groups g ON g.id = f.group_id
      WHERE g.key = '學'`
  );
  if (learn !== "cn:学 hk:學 jp:学 old:學 tw:學") {
    fail(`regional forms of 學 are "${String(learn)}"`);
  }

  // Taiwan's official count, from CNS 11643: 返 is 8 strokes there and 7 in Japan. Unihan's single
  // count would give 7, so this fails if Taiwan's stroke data did not come through.
  const returnTw = Number(
    scalar(
      `SELECT f.strokes FROM regional_forms f JOIN regional_groups g ON g.id = f.group_id
        WHERE g.key = '返' AND f.region = 'tw'`
    )
  );
  if (returnTw !== 8) {
    fail(`Taiwan's stroke count for 返 is ${returnTw}, not 8 (CNS 11643)`);
  }

  // Readings and frequency (spec 22, phase 5): 學 is common in every region, so a missing rank or
  // reading in its group means a corpus or Unihan field was misread, not that the data lacks it.
  const missing = Number(
    scalar(
      `SELECT COUNT(*) FROM regional_forms f JOIN regional_groups g ON g.id = f.group_id
        WHERE g.key = '學' AND f.region <> 'old'
          AND (f.freq IS NULL OR (f.region <> 'jp' AND f.reading IS NULL))`
    )
  );
  if (missing !== 0) {
    fail(
      `${missing} of 學's regional forms lack a frequency rank or a reading`
    );
  }

  // Wiktionary's notes (spec 22, phase 6): 学's page says it was simplified from 學, so a build that
  // lost or misread the extraction fails here.
  const learnNote = scalar(
    "SELECT blocks_json FROM regional_notes WHERE char = '学' AND section = 'Translingual'"
  );
  if (typeof learnNote !== "string" || !learnNote.includes("學")) {
    fail(`学's Wiktionary note does not name 學: "${String(learnNote)}"`);
  }
  // Japanese etymologies, by reading: 国's page gives くに (Old Japanese) and こく (Middle Chinese).
  const countryNote = scalar(
    "SELECT blocks_json FROM regional_notes WHERE char = '国' AND section = 'Japanese'"
  );
  if (
    typeof countryNote !== "string" ||
    !countryNote.includes("くに") ||
    !countryNote.includes("こく")
  ) {
    fail(
      `国's Japanese note does not give くに and こく: "${String(countryNote)}"`
    );
  }
  // And its meanings in Chinese: 學's page defines it ("to learn; to study"), where 学's points at it.
  const learnMeanings = scalar(
    "SELECT senses_json FROM regional_meanings WHERE char = '學'"
  );
  if (
    typeof learnMeanings !== "string" ||
    !learnMeanings.includes("to learn")
  ) {
    fail(
      `學's meanings in Chinese do not say "to learn": "${String(learnMeanings)}"`
    );
  }
}

db.close();

// 3. The compressed artifact matches its own sha256 sidecar (what the downloader will verify).
if (zstPath !== undefined) {
  if (!existsSync(zstPath)) fail(`compressed artifact not found: ${zstPath}`);
  if (!existsSync(`${zstPath}.sha256`)) {
    fail(`checksum sidecar not found: ${zstPath}.sha256`);
  }
  const expected = readFileSync(`${zstPath}.sha256`, "utf8").trim();
  const hash = createHash("sha256");
  await pipeline(createReadStream(zstPath), hash);
  const actual = hash.digest("hex");
  if (actual !== expected) {
    fail(
      `checksum mismatch for ${zstPath}: sidecar ${expected.slice(0, 12)}… vs actual ${actual.slice(0, 12)}…`
    );
  }
}

console.log(
  `verify-db: OK — ${isNames ? "names" : "word"} DB at ${dbPath}${zstPath ? ` (+ ${zstPath} checksum)` : ""}`
);
