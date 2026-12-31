import { useEffect, useMemo, useRef, useState } from "react";
import {
  Autocomplete,
  Menu,
  MenuItem,
  Popover,
  Text,
  Token,
  TokenField,
  TokenInput,
  TokenFieldValue
} from "react-aria-components";
import {
  setTokenFieldSelection,
  tokenFieldPositionToDOMRange
} from "react-aria-components/TokenField";
import type { TokenFieldSegment } from "react-aria-components/TokenField";
import {
  findClassifier,
  matchClassifiers,
  type Classifier
} from "../../shared/classifiers";
import { TagSearchValue, textOf, tokensOf } from "./TagSearchValue";
import {
  editingChord,
  insertAsPaste,
  readClipboardText
} from "./webviewShortcuts";
import { Icon } from "./Icon";
import styles from "./TagSearchField.module.css";

interface TagSearchFieldProps {
  /**
   * The query's free text, as the app understands it.
   *
   * Not a fully controlled value: the field owns its `TokenFieldValue` (caret and undo history live
   * there), and this is adopted only when it DIVERGES from what the field shows — see the sync
   * below. That is what lets "Look Up Selection", a handwriting pick, or a cross-reference tap set
   * the query from outside without a parent clobbering the caret on every keystroke.
   */
  text: string;
  /** The tag filters the app has applied, by id. Adopted like `text`: a search from outside clears them. */
  tags?: readonly string[];
  /** The free text and the tag filters, whenever either changes. */
  onChange: (text: string, tags: Classifier[]) => void;
  /** Enter with exactly one tag and no text: open that tag's list instead of searching. */
  onOpenTag: (id: string) => void;
  /**
   * How many results each candidate tag would leave, given the tags already applied. Suggestions
   * that would narrow to zero are dropped — see `suggestions` below.
   */
  refineCounts?: ReadonlyMap<string, number>;
  /**
   * Whether the names dictionary is provisioned. `#name`/`#place` are dropped from the suggestions
   * when it is not — they are backed by a separate ~400MB opt-in download, and a filter that can
   * only ever return nothing is worse than one that is absent.
   */
  namesAvailable?: boolean;
  inputRef?: React.RefObject<HTMLDivElement | null>;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}

/**
 * A field value holding `text`, with any `#tag` in it already tokenised.
 *
 * Built by REPLAYING the text through `replaceRange` rather than constructing segments directly, so
 * it goes through the same `tokenize` path typing does — a query restored from persistence and one
 * typed by hand then produce identical values.
 */
const valueOf = (text: string): TagSearchValue =>
  new TagSearchValue([]).replaceRange(
    { index: 0, offset: 0 },
    { index: 0, offset: 0 },
    text
  );

const NO_TAGS: readonly string[] = [];

/** The tags in a field value, as one comparable string. */
const tagKey = (value: TagSearchValue): string =>
  tokensOf(value)
    .map((c) => c.id)
    .join(" ");

/**
 * The search box, with `#tag` filters as inline tokens (#27).
 *
 * Built on React Aria's documented TokenField-plus-Autocomplete pattern. That matters: a
 * hand-rolled suggestion list looked right and was not — `Autocomplete` is what routes ↑/↓/Enter
 * into the menu while the caret stays in the field, and getting that wiring by hand meant arrow
 * keys that moved an invisible selection. `Menu` also owns its own focus and scroll behaviour, so
 * the highlight follows the keyboard without a manual `scrollIntoView`.
 *
 * `role="searchbox"` is kept deliberately. The field replaces a `SearchField`, and thirty-five
 * tests plus every keyboard hand-off already address it that way.
 */
export const TagSearchField = ({
  text,
  tags: appliedTags = NO_TAGS,
  onChange,
  onOpenTag,
  refineCounts,
  namesAvailable = false,
  inputRef,
  onKeyDown
}: TagSearchFieldProps): React.ReactElement => {
  // The field always has a ref: `Popover` requires a `triggerRef` and throws on `undefined`, so an
  // optional prop cannot be passed straight through. The caller's ref, when given, is used instead.
  const ownRef = useRef<HTMLDivElement>(null);
  const boxRef = inputRef ?? ownRef;

  // Seeded from `text`, not empty: the query survives the webview document being recreated (the
  // navigation machine persists it), so on remount there can already be a query to show.
  const [value, setValue] = useState(() => valueOf(text));

  /**
   * Adopt a query set from OUTSIDE the field.
   *
   * Syncing only when the incoming text DIFFERS from what the field shows is what makes both
   * directions work: ordinary typing round-trips to the same string and is skipped, leaving the
   * caret alone, while a genuine external write replaces the content.
   */
  const outside = appliedTags.join(" ");
  const [adopted, setAdopted] = useState({ text, tags: outside });
  if (text !== adopted.text || outside !== adopted.tags) {
    setAdopted({ text, tags: outside });
    if (text !== textOf(value) || outside !== tagKey(value)) {
      setValue(valueOf(text));
    }
  }

  /**
   * Keep the caret in view, the way a native single-line input does.
   *
   * The field clips instead of wrapping (see `.input` in the stylesheet), and a contenteditable does
   * NOT scroll to follow its own caret — measured, `scrollLeft` stayed at 0 while the text ran to
   * more than twice the field's width, so a long query was typed into characters the reader could
   * not see. A native `<input>` scrolls here for free; this element has to be told.
   *
   * Deferred a frame because the DOM still holds the PREVIOUS text at the moment `apply` runs: the
   * new value renders on React's next commit, and scrolling before that measures the old width.
   */
  const revealCaret = (): void => {
    requestAnimationFrame(() => {
      const el = boxRef.current;
      if (!el) return;
      const selection = el.ownerDocument.getSelection();
      const box = el.getBoundingClientRect();
      if (
        selection === null ||
        selection.rangeCount === 0 ||
        !el.contains(selection.focusNode)
      ) {
        // No caret to follow — a programmatic set, or the clear button. Show the end, which is what
        // a reader expects to be looking at after their last keystroke.
        el.scrollLeft = el.scrollWidth;
        return;
      }
      const caret = selection.getRangeAt(0).getBoundingClientRect();
      // `padding-right` reserves room for the clear button, so the usable right edge stops short of
      // the element's own. Without this the caret hides beneath the button at the end of a query.
      const gutter = parseFloat(getComputedStyle(el).paddingRight) || 0;
      const left = box.left;
      const right = box.right - gutter;
      // BOTH directions. Arrow-left happens to scroll back on its own; arrow-right does not, and
      // measured, the caret ran off the right edge with scrollLeft stuck at 0.
      if (caret.right > right) el.scrollLeft += caret.right - right;
      else if (caret.left < left) el.scrollLeft -= left - caret.left;
    });
  };

  const apply = (next: TagSearchValue): void => {
    setValue(next);
    onChange(textOf(next), tokensOf(next));
    revealCaret();
  };

  /**
   * Show a draft without searching it.
   *
   * The field still updates — the reader must see what they are typing — but `onChange` is withheld,
   * so no query is run for it.
   */
  const showWithoutSearching = (next: TagSearchValue): void => {
    setValue(next);
    revealCaret();
  };

  /**
   * The last value withheld during composition, or null when nothing is pending.
   *
   * `compositionend` carries the committed TEXT, not a `TagSearchValue`, and rebuilding one from
   * that text would lose the tokens already in the field. Keeping the value the field last computed
   * is what lets the search fire with tags intact.
   */
  const pending = useRef<TagSearchValue | null>(null);

  /**
   * The current `onChange`, reachable from a listener that is subscribed once.
   *
   * The prop is a fresh arrow function on every render, so depending on it directly would tear down
   * and re-add the listeners below on each keystroke — mid-composition, which is exactly when the
   * IME must not be disturbed.
   */
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  /**
   * Whether the `onChange` now arriving belongs to an uncommitted IME draft.
   *
   * Written by a listener on the element rather than read from `window.event`: React Aria calls
   * `onChange` from inside a `setState` updater, and `window.event` is already undefined by then —
   * measured, it survives the synchronous listener and is gone one microtask later.
   *
   * The source of truth is the EVENT's own `isComposing`, not a flag latched on `compositionstart`.
   * Measured in Chromium: Escape mid-composition abandons the draft WITHOUT a `compositionend` —
   * that event does not arrive until blur — so a latched flag would stay stuck and silently
   * suppress every search until the field lost focus. `isComposing` is false on the very next
   * keystroke, which makes this self-correcting where a flag is not.
   */
  const composingInput = useRef(false);
  useEffect((): (() => void) => {
    const el = boxRef.current;
    if (!el) return () => undefined;
    const onInput = (e: Event): void => {
      composingInput.current = e instanceof InputEvent && e.isComposing;
    };
    /**
     * Search the committed word, once.
     *
     * Chromium delivers the committed text in an `input` event whose `isComposing` is still TRUE,
     * and fires `compositionend` only after it — measured, in that order, for both the
     * convert-on-Space path and a direct commit. So the final value is one that
     * `applyUnlessComposing` WITHHELD, and this is where it gets searched; waiting for a later
     * keystroke would mean never searching it at all.
     */
    const onCompositionEnd = (): void => {
      composingInput.current = false;
      const next = pending.current;
      pending.current = null;
      // Null when the composition changed nothing we withheld — an Escape that already resolved, or
      // a commit identical to what was showing. Nothing to search.
      if (next === null) return;
      onChangeRef.current(textOf(next), tokensOf(next));
    };
    el.addEventListener("input", onInput);
    el.addEventListener("compositionend", onCompositionEnd);
    return (): void => {
      el.removeEventListener("input", onInput);
      el.removeEventListener("compositionend", onCompositionEnd);
    };
  }, [boxRef]);

  /**
   * Don't search what the IME has not committed yet.
   *
   * Typing 日本 passes through に, にほ, にほん before the kanji — drafts the reader never asked to
   * look up. Searching each one is not merely wasted work: にほ is a real entry (二歩), so the
   * results flash confidently wrong answers on the way to the right one.
   *
   * React Aria handles composition for the caret and the token DOM, but deliberately still emits
   * `onChange` for every draft — its own comment says it keeps doing so "to ensure that things like
   * autocomplete work". Withholding the search is therefore ours to do.
   */
  const applyUnlessComposing = (next: TagSearchValue): void => {
    if (composingInput.current) {
      pending.current = next;
      showWithoutSearching(next);
      return;
    }
    pending.current = null;
    apply(next);
  };

  /**
   * Guard against React Aria delivering one keydown twice.
   *
   * `useTokenField` routes `onKeyDown` through `useKeyboard`, and a single press arrives as two
   * identical events — same key, same `repeat: false`, same native event object. Nothing in the
   * event data distinguishes them and neither `preventDefault` nor `stopPropagation` helps, since
   * both deliveries originate inside the library. Remembering the native event is what makes the
   * actions that are NOT idempotent — opening a category, and inserting a paste — fire once.
   */
  const handledKey = useRef<Event | null>(null);
  const once = (e: React.KeyboardEvent): boolean => {
    if (handledKey.current === e.nativeEvent) return false;
    handledKey.current = e.nativeEvent;
    return true;
  };

  /**
   * Select All and Paste, neither of which a webview delivers to this field.
   *
   * The why is one story and lives in `webviewShortcuts.ts`; the short version is that VS Code
   * suppresses an editing chord's browser default and then fails to replace it, so #4 (Cmd+A) and
   * #7 (Cmd+V) are the same bug seen through two keys.
   *
   * Select All goes through React Aria's own `setTokenFieldSelection` rather than
   * `execCommand("selectAll")` or a hand-built `Range`, so the tokens stay atomic and the field's
   * internal caret bookkeeping moves with it. Paste is re-delivered as the `beforeinput` the field
   * already knows how to apply — see `insertAsPaste`.
   */
  const runChord = (e: React.KeyboardEvent): boolean => {
    const el = boxRef.current;
    if (!el) return false;
    const chord = editingChord(e.nativeEvent);
    if (chord === undefined) return false;

    if (chord === "selectAll") {
      e.preventDefault();
      const { segments } = value;
      const last = segments.length - 1;
      // React Aria 1.22 replaced the (anchor, current) position PAIR with a `SelectedRange` holding
      // both, so the two positions are constructed into one argument rather than passed as two.
      setTokenFieldSelection(
        el,
        new TokenFieldValue.SelectedRange(
          { index: 0, offset: 0 },
          // The end of the final segment. An empty field has no segments, in which case the start
          // position is already the end and the call is a no-op.
          last < 0
            ? { index: 0, offset: 0 }
            : { index: last, offset: segments[last].text.length }
        )
      );
      return true;
    }

    // Paste. `preventDefault` goes first and unconditionally: where the native paste DOES still
    // work (Windows, Linux), letting it run alongside ours would insert the clipboard twice, and
    // suppressing it after the await would be too late. Everything below re-creates what was
    // suppressed.
    e.preventDefault();
    // `once` matters here in a way it does not for Select All: React Aria delivers each keydown
    // twice, and selecting the same range twice is harmless while inserting twice is the bug.
    if (!once(e)) return true;
    void (async (): Promise<void> => {
      const pasted = await readClipboardText();
      if (pasted !== undefined) insertAsPaste(el, pasted);
    })();
    return true;
  };

  /**
   * Where the `#` the user is typing starts, and the fragment after it.
   *
   * `findText` searching BACKWARD from the caret is React Aria's own idiom for this (their example
   * anchors `@`/`/` mentions the same way). The anchor doubles as the popover's position target, so
   * the menu opens under the tag being typed rather than under the whole field.
   */
  const [anchor, fragment] = useMemo(() => {
    const found = value.findText(
      value.caretPosition,
      TokenFieldValue.Direction.Backward,
      /(?<=^|\s)#/u
    );
    if (found === null) return [null, null] as const;
    return [found, value.slice(found, value.caretPosition).toString()] as const;
  }, [value]);

  const applied = useMemo(
    () => new Set(tokensOf(value).map((c) => c.id)),
    [value]
  );

  /**
   * The candidate tags.
   *
   * Excludes tags already in the box, and — once `refineCounts` is known — any tag that would
   * narrow the results to zero. Offering a combination that yields nothing is worse than offering
   * nothing: it looks like a working filter until you pick it.
   */
  const suggestions = useMemo(() => {
    if (fragment === null) return [];
    return matchClassifiers(fragment, 30, applied).filter((c) => {
      // Names and places need a dictionary that may not be downloaded.
      if (
        !namesAvailable &&
        c.kind === "result" &&
        (c.result === "name" || c.result === "place")
      ) {
        return false;
      }
      // Anything that would narrow the results to zero — including nonsense type combinations
      // like `#kanji #verb-godan`, which the host reports as 0 rather than needing a rule here.
      return refineCounts === undefined || (refineCounts.get(c.id) ?? 1) > 0;
    });
  }, [fragment, applied, refineCounts, namesAvailable]);

  /**
   * Remove a token by clicking it.
   *
   * Located by IDENTITY in `value.segments` rather than by matching its text: the same tag can only
   * appear once (already-applied tags are excluded from suggestions), but identity is exact and
   * survives a future where that stops being true.
   *
   * Deletes the token AND a single following space, which is what `complete` inserted — otherwise
   * removing two tags in a row leaves a run of orphaned spaces behind.
   */
  const removeToken = (segment: TokenFieldSegment<Classifier>): void => {
    const index = value.segments.indexOf(segment);
    if (index < 0) return;
    const after = value.segments.at(index + 1);
    const trailing = after?.type === "text" && after.text.startsWith(" ");
    apply(
      value.replaceRange(
        { index, offset: 0 },
        trailing
          ? { index: index + 1, offset: 1 }
          : { index, offset: segment.text.length },
        ""
      )
    );
  };

  /** Replace the fragment under the caret with a chosen tag, as a token plus a trailing space. */
  const complete = (classifier: Classifier): void => {
    if (anchor === null) return;
    // Computed from the current `value` and applied through `apply`, NOT inside a `setValue`
    // updater: React may invoke an updater more than once for a single event, and `onChange` is a
    // side effect that must fire exactly once per commit.
    //
    // `replaceRangeWithSegments` inserts the token AND the space that follows it in one edit, so
    // the caret ends up after both. Writing text and letting it re-tokenise left the caret on the
    // far side of the new pill — the "cursor lands before the tag" bug.
    apply(
      value.replaceRangeWithSegments(
        anchor,
        value.caretPosition,
        [
          { type: "token", text: `#${classifier.id}`, value: classifier },
          { type: "text", text: " " }
        ],
        false
      )
    );
  };

  return (
    <Autocomplete>
      <div className={styles.wrap}>
        <TokenField
          aria-label="Search the dictionary"
          role="searchbox"
          value={value}
          onChange={applyUnlessComposing}
          className={styles.field}
          autoFocus
          onKeyDown={(e) => {
            // Clipboard and selection chords the webview does not deliver (#4, #7). Select All is
            // idempotent under React Aria's doubled delivery; paste is guarded by `once` inside
            // `runChord`, since inserting twice is exactly the failure to avoid.
            if (runChord(e)) return;
            // Enter on a lone tag opens its list — the keyboard shortcut for browsing to it. Only
            // when the menu is CLOSED; with it open, Autocomplete's Enter commits the highlighted
            // suggestion, and the two must not collide.
            if (e.key === "Enter" && suggestions.length === 0) {
              const tags = tokensOf(value);
              if (tags.length === 1 && textOf(value) === "") {
                e.preventDefault();
                if (!once(e)) return;
                onOpenTag(tags[0].id);
                return;
              }
            }
            // Caret movement changes nothing about the VALUE, so `apply` never runs for it — but
            // the field clips, so Home/End and the arrows can walk the caret out of view. Measured:
            // arrow-right left it off the right edge with scrollLeft stuck at 0.
            revealCaret();
            onKeyDown?.(e);
          }}
        >
          <TokenInput ref={boxRef} className={styles.input}>
            {(segment) => (
              <Token
                className={styles.token}
                // Click to remove. `onPointerDown` rather than click so the field does not first
                // move the caret into the token being deleted, and `preventDefault` keeps focus in
                // the input — removing a filter is mid-query, not the end of one.
                onPointerDown={(e) => {
                  e.preventDefault();
                  removeToken(segment);
                }}
              >
                {/* The token renders the classifier's LABEL ("N5"), not the raw id, so a committed
                    filter reads the way the browse tree names it. `value` is absent for a token
                    restored from text, so resolve by id as a fallback. */}
                {segment.value?.label ??
                  findClassifier(segment.text)?.label ??
                  segment.text}
                {/* Stays a native `title` where everything else moved to `InfoTip`: this glyph is
                    `aria-hidden`, i.e. decoration inside the Token that owns the real interaction.
                    An InfoTip would have to make it focusable to attach its description, which
                    means putting a tab stop on hidden content — a worse outcome than an unstyled
                    tooltip. */}
                <span
                  className={styles.tokenRemove}
                  title={`Remove ${segment.value?.label ?? segment.text}`}
                  aria-hidden="true"
                >
                  <Icon name="close" />
                </span>
              </Token>
            )}
          </TokenInput>
        </TokenField>
        {/* Clears the whole query — text and every tag — in one action. Inside the field's box
            rather than beside it, so it reads as part of the input the way a search field's clear
            affordance always does. Hidden when there is nothing to clear. */}
        {value.segments.length > 0 && value.toString() !== "" ? (
          <button
            type="button"
            className={styles.clear}
            aria-label="Clear search"
            // Same reasoning as the token's: keep focus in the field so the user can keep typing.
            onPointerDown={(e) => e.preventDefault()}
            // The click, not the press: Enter and Space make a click and no pointer event.
            onClick={() => {
              apply(new TagSearchValue([]));
              boxRef.current?.focus();
            }}
          >
            <Icon name="close" />
          </button>
        ) : null}
      </div>

      <Popover
        triggerRef={boxRef}
        isOpen={anchor !== null && suggestions.length > 0}
        isNonModal
        placement="bottom start"
        // "MenuTrigger" so the popover does not steal focus: the caret stays in the field and the
        // menu is driven by `Autocomplete` from there.
        trigger="MenuTrigger"
        className={styles.popover}
        // `null` falls back to the trigger's own rect, which is the right behaviour in the window
        // where the anchor has gone but the popover has not yet closed.
        getTargetRect={(target) =>
          anchor === null
            ? null
            : tokenFieldPositionToDOMRange(
                target,
                anchor
              ).getBoundingClientRect()
        }
      >
        <Menu
          className={styles.suggestions}
          items={suggestions}
          dependencies={[anchor, refineCounts]}
        >
          {(item: Classifier) => (
            <MenuItem
              id={item.id}
              className={styles.suggestion}
              textValue={item.label}
              onAction={() => complete(item)}
            >
              <Text slot="label" className={styles.suggestionLabel}>
                {item.label}
              </Text>
              <Text slot="description" className={styles.suggestionTag}>
                {refineCounts === undefined
                  ? `#${item.id}`
                  : `#${item.id} · ${(refineCounts.get(item.id) ?? 0).toLocaleString()}`}
              </Text>
            </MenuItem>
          )}
        </Menu>
      </Popover>
    </Autocomplete>
  );
};
