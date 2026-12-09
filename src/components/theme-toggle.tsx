import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import {
  THEME_CHANGE_EVENT,
  applyThemeMode,
  isThemeMode,
  readThemeMode,
  setThemeMode,
  type ThemeMode,
} from "@/lib/theme";

const MODES: readonly ThemeMode[] = ["system", "light", "dark"];

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>("system");

  useEffect(() => {
    const initial = readThemeMode();
    setMode(initial);
    applyThemeMode(initial);

    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent<ThemeMode>).detail;
      if (isThemeMode(detail)) setMode(detail);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);

    if (typeof window.matchMedia !== "function") {
      return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => {
      setMode((current) => {
        if (current === "system") applyThemeMode("system");
        return current;
      });
    };
    media.addEventListener("change", onMediaChange);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      media.removeEventListener("change", onMediaChange);
    };
  }, []);

  const icons = {
    system: { Icon: Monitor, label: "System theme" },
    light: { Icon: Sun, label: "Light theme" },
    dark: { Icon: Moon, label: "Dark theme" },
  } as const;

  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      className="paper-well inline-flex items-center gap-0.5 rounded-sm p-0.5"
    >
      {MODES.map((item) => {
        const { Icon, label } = icons[item];
        const active = mode === item;
        return (
          <button
            key={item}
            type="button"
            role="radio"
            onClick={() => setThemeMode(item)}
            aria-checked={active}
            aria-label={label}
            title={label}
            className={`inline-flex size-7 items-center justify-center rounded-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
              active ? "paper-btn text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
