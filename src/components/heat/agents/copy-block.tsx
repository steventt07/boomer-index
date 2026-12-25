import { useRef, useState } from "react";

/** Something to copy, shown whole, with a button. `code` is for commands and addresses. */
export function CopyBlock({ text, label, code }: { text: string; label: string; code?: boolean }) {
  const words = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied. Now paste it.");
    } catch {
      window.getSelection()?.selectAllChildren(words.current!);
      setSaid("Your browser said no. The text is selected, so copy it by hand.");
    }
  };
  return (
    <div className="bi-copy">
      <p ref={words} className={code ? "font-code" : undefined}>
        {text}
      </p>
      <div>
        <button type="button" className="bi-solid" onClick={() => void copy()}>
          {label}
        </button>
        <span role="status">{said}</span>
      </div>
    </div>
  );
}
