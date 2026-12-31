import { describe, expect, it } from "vite-plus/test";
import { verifyDownload } from "../checksum";

const bytes = new TextEncoder().encode("abc");
const SHA256 = "sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=";

describe("a downloaded file", () => {
  it("is accepted when it is the one that was tested", () => {
    expect(() => verifyDownload("x", bytes, SHA256)).not.toThrow();
  });

  it("is refused when it changed, or was never recorded", () => {
    // WHY: these files go into every package, a native addon among them. A replaced file at the same address would reach every user, and nothing else in the build looks inside.
    const changed = new TextEncoder().encode("abd");
    expect(() => verifyDownload("x", changed, SHA256)).toThrow(/x is not/u);
    expect(() => verifyDownload("x", bytes, undefined)).toThrow(/no checksum/u);
  });
});
