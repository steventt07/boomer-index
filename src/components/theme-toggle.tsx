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
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5"
    >
      {MODES.map((item) => {
        const { Icon, label } = icons[item];
        const active = mode === item;
        return (
          <button
            key={item}
            type="button"
            onClick={() => setThemeMode(item)}
            aria-pressed={active}
            aria-label={label}
            title={label}
            className={`inline-flex size-8 items-center justify-center rounded-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember ${
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
