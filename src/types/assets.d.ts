declare module "*.b64?raw" {
  const content: string;
  export default content;
}

declare module "*.wasm?module" {
  const wasmModule: WebAssembly.Module | string | null;
  export default wasmModule;
}
