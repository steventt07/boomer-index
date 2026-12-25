import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useRoaster } from "@/hooks/use-roaster";
import {
  STANCE_LABEL,
  STANCES,
  type Crowd,
  type MyMarks,
  type RoastCompany,
  type Stance,
} from "@/lib/roasts";
import { getMyMarks, voteOnCompany } from "@/lib/roasts.functions";
import { count, crowdOptions, crowdShare, disagreement } from "./feed-data";

/** What visitors say, next to what we say. Two sentences, so nobody mistakes them for one score. */
export function CrowdMeter({ company }: { company: RoastCompany }) {
  const { domain, score } = company;
  const client = useQueryClient();
  const { me, status, withRoaster } = useRoaster();
  const [problem, setProblem] = useState("");
  const { data } = useQuery(crowdOptions(domain));
  const voteKey = ["roasts", "my-vote", domain, me?.handle];
  const { data: marks } = useQuery({
    queryKey: voteKey,
    queryFn: () => getMyMarks({ data: { roastIds: [], domains: [domain] } }),
    enabled: status === "ready",
  });
  if (!data?.enabled) return null;

  const { crowd } = data;
  const mine = marks?.votes[domain] ?? null;
  const share = crowdShare(crowd);
  const votes = crowd.cooked + crowd.cooking;
  const gap = disagreement(share, score);

  const put = (next: Crowd, vote: Stance | null) => {
    client.setQueryData(["roasts", "crowd", domain], { enabled: true, crowd: next });
    client.setQueryData<MyMarks>(voteKey, {
      reactions: {},
      votes: vote ? { [domain]: vote } : {},
    });
  };
  const call = async (pressed: Stance) => {
    const stance = pressed === mine ? null : pressed;
    const next = { ...crowd };
    if (mine) next[mine] = Math.max(0, next[mine] - 1);
    if (stance) next[stance] += 1;
    put(next, stance);
    setProblem("");
    try {
      const result = await voteOnCompany({ data: { domain, stance } });
      if (result.ok) return put(result.crowd, stance);
      setProblem(result.message);
    } catch {
      setProblem("That didn’t go through. Try again.");
    }
    put(crowd, mine);
  };

  return (
    <section className="bi-crowd" aria-label="What the crowd says">
      <p className="bi-crowd-says">
        {share === null ? (
          <b>Too few votes yet.</b>
        ) : (
          <>
            The crowd says <b>{share}% cooked.</b>
          </>
        )}{" "}
        <span>{score === null ? "We have no score yet." : `We say ${score}%.`}</span>
      </p>
      {gap && <p className="bi-crowd-gap">{gap}</p>}
      <div className="bi-crowd-call" role="group" aria-label="Make your call">
        {STANCES.map((stance) => (
          <button
            key={stance}
            type="button"
            data-call={stance}
            aria-pressed={mine === stance}
            style={{ flexGrow: share === null ? 1 : Math.max(1, crowd[stance]) }}
            onClick={() => withRoaster(() => void call(stance), { kind: "vote", domain, stance })}
          >
            <span>{STANCE_LABEL[stance]}</span>
            {share !== null && <span>{count(crowd[stance])}</span>}
          </button>
        ))}
      </div>
      <p className="bi-crowd-note" role="status">
        {problem ||
          (mine
            ? `You said ${STANCE_LABEL[mine].toLowerCase()}. Tap it again to take it back.`
            : votes === 0
              ? "One tap to go first."
              : `${votes === 1 ? "1 person" : `${count(votes)} people`} so far. One tap to join in.`)}
      </p>
    </section>
  );
}
