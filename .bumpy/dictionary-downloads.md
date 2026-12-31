---
vscode-jisho: patch
---

**The first dictionary download no longer fails at the end.** A cleanup that runs three seconds after Jisho starts could delete the file a new user was still downloading. It now leaves recent downloads alone, and two VS Code windows can download at the same time.

**A dictionary update that fails now says so.** It used to end without a word and leave the panel at "Updating the dictionary". On Windows the message tells you when another VS Code window is in the way.

Reporting an issue no longer starts the dictionary download.
