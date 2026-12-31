/**
 * The search terms of an English gloss. Apart from the build, which runs when it is imported, so that they can be tested.
 */

/** A gloss without its notes in parentheses, which may hold others: `dog (Canis (lupus) familiaris)` is `dog`. */
export const withoutNotes = (gloss: string): string => {
  let text = gloss;
  let before: string;
  // Innermost first, until none are left.
  do {
    before = text;
    text = text.replaceAll(/\s*\([^()]*\)/gu, "");
  } while (text !== before);
  return text.replaceAll(/\s+/gu, " ").trim();
};

/** Latin letters without their marks, as they are typed: `Tōkaidō` is `Tokaido`. */
export const withoutMarks = (text: string): string =>
  text
    .normalize("NFD")
    .replaceAll(/\p{M}+/gu, "")
    .normalize("NFC");

/** The words of some text, lower-cased. One with marks is there both with and without them. */
export const wordsOf = (text: string): Set<string> => {
  const lower = text.normalize("NFC").toLowerCase();
  return new Set(
    [lower, withoutMarks(lower)]
      .flatMap((t) => t.split(/[^\p{Script=Latin}\d']+/u))
      .filter((w) => w.length > 1)
  );
};

/** The texts a gloss is found by besides itself: without its notes, and without its marks. */
export const glossVariants = (gloss: string): string[] => {
  const bare = withoutNotes(gloss);
  const variants = new Set([bare, withoutMarks(gloss), withoutMarks(bare)]);
  variants.delete(gloss);
  variants.delete("");
  return [...variants];
};
