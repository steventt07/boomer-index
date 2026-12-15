export type BoomerGateConfig = {
  apiBase: string;
  domains: string[];
  manifestFiles: string[];
  maxScore: number;
  blockBreached: boolean;
  blockActiveCritical?: boolean;
  blockCriticalSubprocessor: boolean;
  failOnUnscored: boolean;
  summaryFile: string;
  outputFile: string;
};

export function extractDomainsFromManifestText(content: string, filenameHint?: string): string[];

export function parseGateConfig(
  env?: Record<string, string | undefined>,
  argv?: string[],
): BoomerGateConfig;

export function formatGateStepSummary(audit: { markdownReport?: string }): string;

export function runBoomerGate(opts?: {
  config?: BoomerGateConfig;
  fetchImpl?: typeof globalThis.fetch;
  readFile?: (file: string) => string;
  writeSummary?: (file: string, text: string) => void;
  writeOutput?: (file: string, text: string) => void;
  log?: (msg: string) => void;
  errorLog?: (msg: string) => void;
}): Promise<{ exitCode: number; audit: unknown }>;
