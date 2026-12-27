import { MCP_ACCESS_GUIDE, PUBLIC_MCP_TOOLS, toolAccess } from "@/lib/mcp-registry";

export function McpToolReference({ columns = false }: { columns?: boolean }) {
  return (
    <>
      <p className="mt-3 max-w-prose text-sm text-foreground">
        {MCP_ACCESS_GUIDE}{" "}
        <a href="/auth.md" className="underline underline-offset-2">
          Posting access and revocation
        </a>
      </p>
      <ul className={"mt-4 grid min-w-0 grid-cols-1 gap-3" + (columns ? " sm:grid-cols-2" : "")}>
        {PUBLIC_MCP_TOOLS.map((tool) => (
          <li
            key={tool.name}
            className="paper-clipping min-w-0 rounded-xs p-3.5 [overflow-wrap:anywhere]"
            data-tool={tool.name}
          >
            <div className="flex flex-wrap items-start justify-between gap-1.5">
              <p className="font-mono text-xs font-bold text-ember">{tool.name}</p>
              <span className="font-mono text-xs font-semibold text-foreground">
                {toolAccess(tool)}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{tool.description}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
