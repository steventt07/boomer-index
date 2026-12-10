import { Resvg, initWasm, type InitInput } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?module";
import inter400B64 from "./og-fonts/inter-400.ttf.b64?raw";
import inter700B64 from "./og-fonts/inter-700.ttf.b64?raw";
import jetbrains400B64 from "./og-fonts/jetbrains-mono-400.ttf.b64?raw";
import jetbrains700B64 from "./og-fonts/jetbrains-mono-700.ttf.b64?raw";

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

let cachedFonts: Uint8Array[] | undefined;
function getFontBuffers(): Uint8Array[] {
  if (!cachedFonts) {
    cachedFonts = [
      decodeBase64(inter400B64),
      decodeBase64(inter700B64),
      decodeBase64(jetbrains400B64),
      decodeBase64(jetbrains700B64),
    ];
  }
  return cachedFonts;
}

let wasmInitPromise: Promise<void> | undefined;

async function resolveWasmInitInput(): Promise<InitInput> {
  if (typeof WebAssembly !== "undefined" && resvgWasm instanceof WebAssembly.Module) {
    return resvgWasm;
  }
  const [{ createRequire }, { readFile }] = await Promise.all([
    import("node:module"),
    import("node:fs/promises"),
  ]);
  const require = createRequire(import.meta.url || "file:///");
  const wasmPath = require.resolve("@resvg/resvg-wasm/index_bg.wasm");
  return new Uint8Array(await readFile(wasmPath));
}

async function ensureResvgInitialized(): Promise<void> {
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      const input = await resolveWasmInitInput();
      await initWasm(input);
    })().catch((error) => {
      wasmInitPromise = undefined;
      throw error;
    });
  }
  await wasmInitPromise;
}

export async function renderSvgToPng(svg: string): Promise<Uint8Array> {
  await ensureResvgInitialized();
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1200 },
    font: {
      fontBuffers: getFontBuffers(),
      defaultFontFamily: "Inter",
      sansSerifFamily: "Inter",
      monospaceFamily: "JetBrains Mono",
    },
  });
  try {
    const rendered = resvg.render();
    try {
      return rendered.asPng();
    } finally {
      rendered.free();
    }
  } finally {
    resvg.free();
  }
}
