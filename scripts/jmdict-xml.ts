/**
 * JMdict's own XML, which the data build reads for the priority tags that jmdict-simplified leaves out.
 *
 * EDRDG is the only publisher, and its server drops connections from some of GitHub's runners for minutes at a time. On 2026-12-31 that failed three CI jobs and the dictionary publish after the 0.6.0 merge, while other runners downloaded the same file. Retrying from the same machine does not help, so the build falls back to a copy on this repository's `jmdict-source` release. The data workflow refreshes that copy every time it publishes.
 */
const JMDICT_XML_URL = "https://www.edrdg.org/pub/Nihongo/JMdict_e.gz";
const JMDICT_COPY_URL =
  "https://github.com/Saeris/vscode-jisho/releases/download/jmdict-source/JMdict_e.gz";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const download = async (fetch: Fetch, url: string): Promise<Uint8Array> => {
  const res = await fetch(url, {
    headers: { "User-Agent": "vscode-jisho-build" }
  });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
};

/**
 * Download the gzipped XML from EDRDG, or our copy of it when EDRDG cannot be reached.
 *
 * `fromCopy` tells the build not to keep the file for upload, so an old copy is never published as a new one.
 */
export const fetchJmdictXml = async (
  fetch: Fetch
): Promise<{ gz: Uint8Array; fromCopy: boolean }> => {
  try {
    return { gz: await download(fetch, JMDICT_XML_URL), fromCopy: false };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `  EDRDG could not be reached (${reason}). Using our copy, which can be older.`
    );
    try {
      return { gz: await download(fetch, JMDICT_COPY_URL), fromCopy: true };
    } catch (copyError) {
      throw new AggregateError(
        [error, copyError],
        "JMdict's XML could not be downloaded from EDRDG or from our copy.",
        { cause: copyError }
      );
    }
  }
};
