import { describe, expect, it } from "vite-plus/test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/** Every module of this repository that `path` runs, itself included. Type-only imports leave nothing behind, so they decide no data. */
const modulesOf = (path: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(path)) return seen;
  seen.add(path);
  for (const { groups } of read(path).matchAll(
    /^(?:import|export)\s+(?!type\b)[^;]*?from\s+"(?<to>\.[^"]+)";/gmu
  )) {
    const base = join(ROOT, dirname(path), groups!.to);
    const file = [base, `${base}.ts`].find((f) => existsSync(f));
    if (file?.endsWith(".ts") === true) {
      modulesOf(relative(ROOT, file).replaceAll("\\", "/"), seen);
    }
  }
  return seen;
};

const inputs = [
  ...modulesOf("scripts/build-data.ts"),
  // Which Lindera splits the example sentences. The build does not import it.
  "scripts/lindera-dict.ts"
];

describe("the workflows that build the dictionary", () => {
  it("finds the modules of the build", () => {
    // WHY: with a pattern that finds nothing, the tests below pass and check nothing.
    expect(inputs).toContain("scripts/glosses.ts");
    expect(inputs).toContain("src/shared/kana.ts");
  });

  it.each(["dictionary", "ci", "e2e", "full-test"])(
    "%s.yml names every module that decides the data",
    (workflow) => {
      // WHY: a module missing here changes the data and nothing notices. The tests run on a cached dictionary built by the old code, and the new one is not published.
      const yaml = read(`.github/workflows/${workflow}.yml`);
      expect(inputs.filter((file) => !yaml.includes(file))).toEqual([]);
    }
  );
});
