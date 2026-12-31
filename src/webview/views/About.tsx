import { useQuery } from "@tanstack/react-query";
import { aboutQuery, browseCountsQuery, diagnosticsQuery } from "../queries";
import { NamesOffer } from "../components/NamesOffer";
import { useNavigate } from "../navigation";
import { CopyButton } from "../components/CopyButton";
import { DetailHeader } from "../components/DetailHeader";
import styles from "./About.module.css";

/**
 * Attribution and provenance. The EDRDG license requires visible attribution for JMdict-derived
 * data, so this view is a license obligation, not decoration. Static credits are listed here;
 * dictionary provenance (revision dates, entry counts) comes live from the DB's meta table.
 */
export const About = (): React.ReactElement => {
  const { back } = useNavigate();
  const { data: meta } = useQuery(aboutQuery());
  const { data: diagnostics } = useQuery(diagnosticsQuery());
  // Names are opt-in. About is where they can always be installed, even after "No thanks" under the
  // search results.
  const { data: namesState } = useQuery(browseCountsQuery());

  return (
    <div className={styles.container}>
      <DetailHeader onBack={back} />
      <div className={styles.body}>
        <div className={styles.section}>
          <h2>Jisho: Japanese Dictionary</h2>
          <p>
            An offline Japanese dictionary for VSCode, inspired by{" "}
            <a href="https://ricoapps.com/">Shirabe Jisho</a>.
          </p>
        </div>

        <div className={styles.section}>
          <h2>Names and places</h2>
          {namesState === undefined ? null : namesState.namesAvailable ? (
            <p>Installed.</p>
          ) : (
            <NamesOffer placement="about" />
          )}
        </div>

        <div className={styles.section}>
          <h2>Dictionary data</h2>
          <p>
            This extension uses the{" "}
            <a href="http://www.edrdg.org/jmdict/j_jmdict.html">JMdict</a>{" "}
            dictionary files, which are the property of the{" "}
            <a href="https://www.edrdg.org/">
              Electronic Dictionary Research and Development Group
            </a>
            , and are used in conformance with the Group&apos;s{" "}
            <a href="https://www.edrdg.org/edrdg/licence.html">licence</a>. Data
            is sourced via{" "}
            <a href="https://github.com/scriptin/jmdict-simplified">
              jmdict-simplified
            </a>
            .
          </p>
          <p>
            Kanji data comes from{" "}
            <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project">
              KANJIDIC2
            </a>{" "}
            (© EDRDG,{" "}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/">
              CC BY-SA 4.0
            </a>
            ) and radical breakdowns from{" "}
            <a href="https://www.edrdg.org/krad/kradinf.html">
              KRADFILE / RADKFILE
            </a>{" "}
            (© EDRDG; RADKFILE2/KRADFILE2 © Jim Rose).
          </p>
          <p>
            Word-level JLPT tags come from{" "}
            <a href="https://www.tanos.co.uk/jlpt/">
              Jonathan Waller&apos;s JLPT Resources
            </a>{" "}
            (
            <a href="https://creativecommons.org/licenses/by-sa/4.0/">
              CC BY-SA 4.0
            </a>
            ), via{" "}
            <a href="https://github.com/stephenmk/yomitan-jlpt-vocab">
              yomitan-jlpt-vocab
            </a>
            . No official JLPT vocabulary list exists, so these levels are an
            unofficial community estimate.
          </p>
          <p>
            Pitch accent data (mora notation) comes from{" "}
            <a href="https://github.com/mifunetoshiro/kanjium">Kanjium</a> by
            Uros O. (derived from NHK/Wadoku work),{" "}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/">
              CC BY-SA 4.0
            </a>
            .
          </p>
          <p>
            Example sentences come from the{" "}
            <a href="https://tatoeba.org/">Tatoeba</a> project (
            <a href="https://creativecommons.org/licenses/by/2.0/fr/deed.en">
              CC BY 2.0 FR
            </a>
            ): the curated Tanaka-corpus subset embedded in JMdict provides the
            per-sense inline examples, and the fuller Tatoeba corpus provides
            the word-level “more examples” pool.
          </p>
          <p>
            The names dictionary (optional download) uses{" "}
            <a href="https://www.edrdg.org/enamdict/enamdict_doc.html">
              JMnedict
            </a>
            , © EDRDG, used under the{" "}
            <a href="https://www.edrdg.org/edrdg/licence.html">EDRDG licence</a>
            .
          </p>
          <p>
            Stroke-order animations are derived from{" "}
            <a href="https://github.com/parsimonhi/animCJK">AnimCJK</a> (©
            FM&amp;SH), whose kanji glyph paths adapt the Arphic PL KaitiM fonts
            and Makemeahanzi under the{" "}
            <a href="https://ftp.gnu.org/non-gnu/chinese-fonts-truetype/LICENSE">
              Arphic Public License
            </a>
            . Its kana drawings carry a different licence, the{" "}
            <a href="https://www.gnu.org/licenses/lgpl-3.0.html">LGPL v3</a>,
            and ship separately for that reason.
          </p>
          <p>
            Visually-similar (“look-alike”) kanji come from{" "}
            <a href="https://lars.yencken.org/datasets/kanji-confusion/">
              Lars Yencken’s kanji-confusion data
            </a>{" "}
            (© Lars Yencken, used under{" "}
            <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>
            ) for the jōyō kanji, with a component-overlap heuristic filling in
            the rest. That part is an approximation, not curated confusable
            pairs.
          </p>
          <p>
            Regional forms follow the method of{" "}
            <a href="https://github.com/sxzz/hanji">hanji</a> (© Kevin Deng,
            MIT): which forms belong together comes from{" "}
            <a href="https://github.com/BYVoid/OpenCC">OpenCC</a> (Apache 2.0),
            whether two regions draw a form alike from the character maps of{" "}
            <a href="https://github.com/adobe-fonts/source-han-sans">
              Source Han Sans and Serif
            </a>{" "}
            (© Adobe, SIL Open Font License), and the regions&apos; lists and
            stroke counts from the{" "}
            <a href="https://www.unicode.org/charts/unihan.html">
              Unihan database
            </a>{" "}
            (© Unicode, Inc.) and, for Taiwan,{" "}
            <a href="https://www.cns11643.gov.tw/">
              CNS 11643 Chinese Standard Interchange Code
            </a>{" "}
            (National Development Council, Taiwan, Open Government Data License
            1.0). Each region's frequency ranks come from its own corpus:
            China's from{" "}
            <a href="https://lingua.mtsu.edu/chinese-computing/statistics/">
              Jun Da&apos;s Modern Chinese Character Frequency List
            </a>{" "}
            (© Jun Da), Hong Kong&apos;s from{" "}
            <a href="https://words.hk/faiman/analysis/">words.hk</a> (public
            domain), Taiwan&apos;s from the{" "}
            <a href="https://teric.naer.edu.tw/wSite/ct?ctNode=645&mp=teric_b&xItem=2068770">
              National Academy for Educational Research
            </a>{" "}
            (open data) and Japan&apos;s from{" "}
            <a href="https://github.com/scriptin/kanji-frequency">
              kanji-frequency
            </a>{" "}
            (CC BY 4.0). The etymologies of the forms and their meanings in
            Chinese are quoted from{" "}
            <a href="https://en.wiktionary.org/">English Wiktionary</a> (CC
            BY-SA 4.0), extracted by{" "}
            <a href="https://github.com/tatuylonen/wiktextract">Wiktextract</a>{" "}
            (<a href="https://kaikki.org/">kaikki.org</a>). The forms are drawn
            in subsets of{" "}
            <a href="https://github.com/notofonts/noto-cjk">Noto Sans CJK</a> (©
            Adobe, SIL Open Font License), renamed Jisho Sans.
          </p>
          {meta ? (
            <table className={styles.metaTable}>
              <tbody>
                <tr>
                  <td>Variant</td>
                  <td>{meta["variant"] ?? "unknown"}</td>
                </tr>
                <tr>
                  <td>Words</td>
                  <td>{meta["wordCount"] ?? "unknown"}</td>
                </tr>
                <tr>
                  <td>Kanji</td>
                  <td>{meta["kanjiCount"] ?? "unknown"}</td>
                </tr>
                <tr>
                  <td>JMdict date</td>
                  <td>{meta["dictDate"] ?? "unknown"}</td>
                </tr>
                <tr>
                  <td>Kanjidic date</td>
                  <td>{meta["kanjidicDate"] ?? "unknown"}</td>
                </tr>
                {meta["jlptMatched"] ? (
                  <tr>
                    <td>JLPT-tagged words</td>
                    <td>{meta["jlptMatched"]}</td>
                  </tr>
                ) : null}
                {meta["pitchRows"] ? (
                  <tr>
                    <td>Pitch-tagged readings</td>
                    <td>{meta["pitchRows"]}</td>
                  </tr>
                ) : null}
                {meta["sentenceRows"] ? (
                  <tr>
                    <td>Example sentences</td>
                    <td>{meta["sentenceRows"]}</td>
                  </tr>
                ) : null}
                <tr>
                  <td>Built</td>
                  <td>{meta["builtAt"] ?? "unknown"}</td>
                </tr>
              </tbody>
            </table>
          ) : null}
        </div>

        <div className={styles.section}>
          <h2>Other credits</h2>
          <p>
            Romaji transliteration by{" "}
            <a href="https://github.com/WaniKani/WanaKana">WanaKana</a> (MIT).
          </p>
          <p>
            The <strong>WK</strong> links on word and kanji pages open a search
            on <a href="https://www.wanikani.com/">WaniKani</a>, a
            kanji-learning service by Tofugu. No WaniKani content is bundled;
            the links are a convenience only.
          </p>
          <p>
            Handwriting recognition is a functional reimplementation of the{" "}
            <a href="http://github.com/asdfjkl/kanjicanvas">KanjiCanvas</a>{" "}
            algorithm (© Dominik Klein, MIT), with drawing by{" "}
            <a href="https://github.com/steveruizok/perfect-freehand">
              perfect-freehand
            </a>{" "}
            (MIT).
          </p>
        </div>

        <div className={styles.section}>
          <h2>Diagnostics</h2>
          <p>
            Your versions and dictionary details, as a Markdown table. Paste it
            into a bug report so the problem can be traced to a build.{" "}
            <strong>Jisho: Report an Issue</strong> fills this in for you
            automatically.
          </p>
          {/* Fetched rather than assembled here: most of the snapshot is only reachable host-side
              (process versions, the OS, the dictionary's .version sidecar), and all three report
              surfaces have to quote the same fields. */}
          {diagnostics ? (
            <CopyButton
              value={diagnostics}
              label="Copy diagnostics as Markdown"
              className={styles.copyDiagnostics}
            >
              Copy diagnostics
            </CopyButton>
          ) : null}
        </div>
      </div>
    </div>
  );
};
