import { Palette } from "lucide-react";
import { useState } from "react";
import { Menu } from "./Menu";

// How the studio itself looks. Kept in this browser; it has nothing to do with the website.

const KEY = "hypomnema-appearance";
const MODES = [
  ["light dark", "Automatic"],
  ["light", "Light"],
  ["dark", "Dark"],
] as const;
/** Each name has its colors in `style.css`. */
const THEMES = [
  ["teal", "Teal"],
  ["ocean", "Ocean"],
  ["iris", "Iris"],
  ["paper", "Paper"],
  ["mono", "Mono"],
] as const;

interface Appearance {
  mode: string;
  theme: string;
}

function read(): Appearance {
  let saved: Partial<Appearance> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    // Storage may be blocked or hold something else. Use the standard look.
  }
  const known = <T extends readonly (readonly [string, string])[]>(all: T, name?: string) =>
    all.some(([key]) => key === name) ? name! : all[0]![0];
  return { mode: known(MODES, saved?.mode), theme: known(THEMES, saved?.theme) };
}

function apply({ mode, theme }: Appearance) {
  document.documentElement.style.colorScheme = mode;
  document.documentElement.dataset["look"] = theme;
}

/** Call before anything is shown, so that the page does not change color while loading. */
export const applyAppearance = () => apply(read());

export function AppearanceMenu() {
  const [appearance, setAppearance] = useState(read);
  const change = (part: Partial<Appearance>) => {
    const next = { ...appearance, ...part };
    setAppearance(next);
    apply(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // It still applies until the studio is closed.
    }
  };
  return (
    <Menu label="Appearance" icon={<Palette aria-hidden />} stay>
      <div className="appearance">
        <fieldset className="segments">
          <legend>Brightness</legend>
          {MODES.map(([mode, name]) => (
            <label key={mode}>
              <input
                type="radio"
                name="mode"
                checked={appearance.mode === mode}
                onChange={() => change({ mode })}
              />
              {name}
            </label>
          ))}
        </fieldset>
        <fieldset className="looks">
          <legend>App theme</legend>
          {THEMES.map(([theme, name]) => (
            <label key={theme} data-look={theme}>
              <input
                type="radio"
                name="look"
                checked={appearance.theme === theme}
                onChange={() => change({ theme })}
              />
              <span aria-hidden className="look-sample" />
              {name}
            </label>
          ))}
        </fieldset>
      </div>
    </Menu>
  );
}
