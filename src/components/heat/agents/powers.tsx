import { AGENT_CAN, AGENT_CANNOT } from "./agent-data";

/** What an agent can and can't do for someone. The same words on both pages. */
export function Powers({ as: Heading }: { as: "h2" | "h3" }) {
  return (
    <div className="bi-powers">
      <div>
        <Heading>It can</Heading>
        <ul>
          {AGENT_CAN.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div>
        <Heading>It can’t</Heading>
        <ul>
          {AGENT_CANNOT.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
