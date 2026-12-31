/**
 * Dictionary download: fetch the zstd-compressed database from this schema's GitHub Release
 * (`dictionary-v7`), verify its sha256, and decompress it into place. Pure Node (fetch/zlib/fs) so it is
 * unit-testable without the vscode API — `ensureDatabase` wraps it in the progress UI. Node 26 ships
 * zstd in node:zlib, matching the build's `.zst` output — no runtime dependency.
 */
import { createWriteStream } from "node:fs";
import { rename, rm, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createZstdDecompress } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { SCHEMA_VERSION, releaseTagFor } from "../shared/schema";

/**
 * Where this build's dictionaries come from: the release tag of the schema it reads.
 *
 * Decoupled from extension releases, so a dictionary refresh needs no new version. Tied to the
 * schema, so a schema change publishes to a new tag and never reaches a version that cannot read it
 * — versions before schema 7 hardcoded `dictionary-latest`, which is why that tag is frozen.
 */
export const DATA_RELEASE_BASE = `https://github.com/Saeris/vscode-jisho/releases/download/${releaseTagFor(SCHEMA_VERSION)}`;

export interface DownloadProgress {
  /** Bytes received so far and the total (from Content-Length; 0 when unknown). */
  (received: number, total: number): void;
}

const fetchOk = async (url: string): Promise<Response> => {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || res.body === null) {
    throw new Error(
      `Download failed: ${url} → ${res.status} ${res.statusText}`
    );
  }
  return res;
};

/**
 * Download `<base>/<prefix>.zst`, verify it against `<base>/<prefix>.zst.sha256`, and decompress it
 * to `destPath` (written via a `.part` temp file, renamed only after verification). Returns the
 * release's version string (from `<base>/<prefix>.zst.version`) for the sidecar. `prefix` selects the
 * artifact — `jisho-full.db` (the word DB) or `jisho-names.db` (the optional names DB).
 */
export const downloadDatabase = async (
  destPath: string,
  onProgress: DownloadProgress,
  base: string = DATA_RELEASE_BASE,
  prefix = "jisho-full.db",
  /**
   * Put the verified download in place. A plain rename by default; an update of a database that is
   * OPEN passes its lifecycle's swap instead, which closes the old handle immediately before the
   * rename and reopens after it — Windows cannot rename onto an open file.
   */
  swap: (part: string, dest: string) => Promise<void> = rename
): Promise<string> => {
  const expectedSha = (
    await (await fetchOk(`${base}/${prefix}.zst.sha256`)).text()
  ).trim();
  const version = (
    await (await fetchOk(`${base}/${prefix}.zst.version`)).text()
  ).trim();

  const res = await fetchOk(`${base}/${prefix}.zst`);
  // fetchOk already rejected null bodies, but the Response type can't carry that narrowing.
  const body = res.body;
  if (body === null) throw new Error("Download failed: empty response body");
  const total = Number(res.headers.get("content-length") ?? 0);
  const hash = createHash("sha256");
  let received = 0;

  // Hash the compressed bytes as they stream past, then decompress into the temp file.
  const hashTap = new Transform({
    transform(chunk: Buffer, _enc, done): void {
      hash.update(chunk);
      received += chunk.length;
      onProgress(received, total);
      done(null, chunk);
    }
  });

  // Its own name, because every VS Code window can download at once, and one window's end would take the shared file from the other.
  const tempPath = `${destPath}.${randomUUID()}.part`;
  try {
    // Readable.from accepts any async iterable — including the fetch body's web ReadableStream —
    // which sidesteps the DOM-vs-node stream type mismatch that Readable.fromWeb trips over.
    await pipeline(
      Readable.from(body),
      hashTap,
      createZstdDecompress(),
      createWriteStream(tempPath)
    );
    const actualSha = hash.digest("hex");
    if (actualSha !== expectedSha) {
      throw new Error(
        `Dictionary checksum mismatch (expected ${expectedSha.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…) — try again later.`
      );
    }
    await swap(tempPath, destPath);
    await writeFile(`${destPath}.version`, version, "utf8");
    return version;
  } catch (err) {
    await rm(tempPath, { force: true });
    throw err;
  }
};

/** Read a previously-written version sidecar, or undefined when absent. */
export const readVersionSidecar = async (
  dbPath: string
): Promise<string | undefined> => {
  try {
    return (await readFile(`${dbPath}.version`, "utf8")).trim();
  } catch {
    return undefined;
  }
};

/**
 * Fetch ONLY the tiny remote `.version` string for an artifact — the cheap check the update flow runs
 * to decide whether a full re-download is warranted, without touching the large `.zst`. Returns
 * undefined on any failure (offline, release missing) so the caller stays offline-safe.
 */
export const fetchRemoteVersion = async (
  base: string = DATA_RELEASE_BASE,
  prefix = "jisho-full.db"
): Promise<string | undefined> => {
  try {
    const res = await fetch(`${base}/${prefix}.zst.version`, {
      redirect: "follow"
    });
    if (!res.ok) return undefined;
    return (await res.text()).trim();
  } catch {
    return undefined;
  }
};
