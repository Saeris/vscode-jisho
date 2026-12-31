import { createHash } from "node:crypto";

/**
 * Refuse a download that is not the file this repository was tested with.
 *
 * What these scripts fetch ends up in every published package, native code included. HTTPS says who sent the file, and not that it is the same one as last time.
 *
 * @param expected `<algorithm>-<base64>`, as npm writes it.
 */
export const verifyDownload = (
  name: string,
  bytes: Uint8Array,
  expected: string | undefined
): void => {
  const algorithm = expected?.slice(0, expected.indexOf("-")) ?? "sha512";
  const actual = `${algorithm}-${createHash(algorithm).update(bytes).digest("base64")}`;
  if (actual === expected) return;
  throw new Error(
    `${name} is not the file this version was tested with.\n  expected ${expected ?? "(no checksum is recorded)"}\n  received ${actual}\n` +
      `After an upgrade, check the new file and record its checksum in scripts/lindera-dict.ts. Otherwise do not ship it.`
  );
};
