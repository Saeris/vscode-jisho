import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vite-plus/test";
import { fetchJmdictXml } from "../jmdict-xml";

const EDRDG = "www.edrdg.org";
const COPY = "github.com";
/** What `fetch` throws when a server drops the connection. */
const REFUSED = new TypeError("fetch failed");

/** A `fetch` that answers by host: bytes, a status, or no connection at all. */
const network =
  (hosts: Record<string, string | number | Error>) =>
  async (url: string): Promise<Response> => {
    const answer = hosts[new URL(url).host];
    if (answer instanceof Error) throw answer;
    return typeof answer === "number"
      ? new Response("", { status: answer })
      : new Response(answer);
  };

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe("downloading JMdict's XML", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads EDRDG's file while EDRDG answers", async () => {
    // WHY: our copy is only as new as the last publish. Preferring it would freeze the priority tags.
    const { gz, fromCopy } = await fetchJmdictXml(
      network({ [EDRDG]: "current", [COPY]: "older" })
    );
    expect(text(gz)).toBe("current");
    expect(fromCopy).toBe(false);
  });

  it.each([REFUSED, 503])(
    "builds from our copy when EDRDG answers %s",
    async (failure) => {
      // WHY: this failed the dictionary publish after the 0.6.0 merge, so users kept the old data. `fromCopy` keeps the workflow from uploading the old file as a new one.
      const { gz, fromCopy } = await fetchJmdictXml(
        network({ [EDRDG]: failure, [COPY]: "older" })
      );
      expect(text(gz)).toBe("older");
      expect(fromCopy).toBe(true);
    }
  );

  it("fails with both reasons when neither can be read", async () => {
    // WHY: a build without the priority tags would succeed and rank every common word at random.
    await expect(
      fetchJmdictXml(network({ [EDRDG]: REFUSED, [COPY]: 404 }))
    ).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: "fetch failed" }),
        expect.objectContaining({ message: expect.stringContaining("404") })
      ]
    });
  });
});
