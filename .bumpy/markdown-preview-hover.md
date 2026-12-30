---
vscode-jisho: minor
---

**Hovers in the Markdown preview.** Point at a Japanese word in VS Code's built-in Markdown preview to see the same card the editor shows: reading, meaning, conjugation, and the grammar notes. It reads through bold text and furigana, and **Open in Jisho** opens the full entry. Pages without any kana are left alone, so Chinese documents are not looked up. The preview looks up every word of a page when it renders, so the Jisho button in its title bar, or `vscode-jisho.hover.markdownPreview`, turns these hovers off by themselves.

Opening a Markdown file now starts Jisho, so once the dictionary is installed, hovers in the editor work without opening the panel first. The dictionary is still downloaded only when you first open the panel. A dictionary update now reaches words the preview has already looked up.
