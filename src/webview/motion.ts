/** Whether the reader asked for less motion: in the operating system, or with VS Code's own "Reduce Motion" setting, which reaches a webview only as a class on the body. */
export const prefersReducedMotion = (): boolean =>
  matchMedia("(prefers-reduced-motion: reduce)").matches ||
  document.body.classList.contains("vscode-reduce-motion");
