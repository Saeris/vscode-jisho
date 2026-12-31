import arrowLeft from "@vscode/codicons/src/icons/arrow-left.svg?raw";
import chevronRight from "@vscode/codicons/src/icons/chevron-right.svg?raw";
import close from "@vscode/codicons/src/icons/close.svg?raw";
import copy from "@vscode/codicons/src/icons/copy.svg?raw";
import debugPause from "@vscode/codicons/src/icons/debug-pause.svg?raw";
import debugRestart from "@vscode/codicons/src/icons/debug-restart.svg?raw";
import debugStop from "@vscode/codicons/src/icons/debug-stop.svg?raw";
import edit from "@vscode/codicons/src/icons/edit.svg?raw";
import home from "@vscode/codicons/src/icons/home.svg?raw";
import info from "@vscode/codicons/src/icons/info.svg?raw";
import play from "@vscode/codicons/src/icons/play.svg?raw";
import settingsGear from "@vscode/codicons/src/icons/settings-gear.svg?raw";
import unmute from "@vscode/codicons/src/icons/unmute.svg?raw";
import styles from "./Icon.module.css";

const ICONS = {
  "arrow-left": arrowLeft,
  "chevron-right": chevronRight,
  close,
  copy,
  "debug-pause": debugPause,
  "debug-restart": debugRestart,
  "debug-stop": debugStop,
  edit,
  home,
  info,
  play,
  "settings-gear": settingsGear,
  unmute
};

export type IconName = keyof typeof ICONS;

/**
 * One of VS Code's own icons (codicons), so the panel's controls match the editor around it.
 *
 * They replace a mix of emoji and text glyphs, which took their colour, size and style from whichever font each one fell back to. An icon is always decorative here: the control that holds it carries the name.
 */
export const Icon = ({ name }: { name: IconName }): React.ReactElement => (
  <span
    className={styles.icon}
    aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: ICONS[name] }}
  />
);
