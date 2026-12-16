import { useCallback, useRef, useState, type MutableRefObject } from "react";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import type { BoomerResult } from "@/lib/scoring";

export type LookupKind = "cached" | "live";

export type LookupResponseLike<TResult extends BoomerResult = BoomerResult> =
  { ok: true; result: TResult } | { ok: false; message: string; code?: string };

export type LookupRequestMeta = {
  id: number;
  startedAt: number;
  kind: LookupKind;
  domainHint?: string | undefined;
  label?: string | undefined;
  refreshStale?: boolean | undefined;
};

export type FreshLookupEntry<TResult extends BoomerResult = BoomerResult> = {
  result: TResult;
  startedAt: number;
  id: number;
};

export type LookupSlotState<TResult extends BoomerResult = BoomerResult> = {
  latestRequestId: number;
  latestStartedAt: number;
  pending: LookupRequestMeta | null;
  applied: {
    id: number;
    startedAt: number;
    kind: LookupKind;
    response: LookupResponseLike<TResult>;
  } | null;
  networkError: boolean;
  freshByDomain: Record<string, FreshLookupEntry<TResult>>;
};

export type LookupAction<TResult extends BoomerResult = BoomerResult> =
  | {
      type: "start";
      id: number;
      startedAt: number;
      kind: LookupKind;
      domainHint?: string | undefined;
      label?: string | undefined;
      refreshStale?: boolean | undefined;
    }
  | {
      type: "resolve";
      id: number;
      startedAt: number;
      kind: LookupKind;
      response: LookupResponseLike<TResult>;
    }
  | {
      type: "reject";
      id: number;
      startedAt: number;
    }
  | {
      type: "apply_local";
      id: number;
      startedAt: number;
      result: TResult;
    }
  | {
      type: "clear";
      id: number;
      startedAt: number;
    };

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export function normalizeLookupDomain(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned =
    raw
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .replace(/^www\./, "")
      .split(/[/?#]/)[0]
      ?.replace(/\.$/, "") ?? "";
  return DOMAIN_RE.test(cleaned) ? cleaned : null;
}

/**
 * Prevents a stale cached payload (from an out-of-order response or a warm isolate cache)
 * from replacing a fresher live or current-methodology report for the same domain.
 */
export function isStaleCachedReplacement(
  incoming: BoomerResult,
  existing: BoomerResult,
  incomingKind: LookupKind,
  existingKind: LookupKind = existing.cached ? "cached" : "live",
): boolean {
  const incomingDomain = normalizeLookupDomain(incoming.company?.domain);
  const existingDomain = normalizeLookupDomain(existing.company?.domain);
  if (!incomingDomain || !existingDomain || incomingDomain !== existingDomain) {
    return false;
  }
  const incomingIsCached = incomingKind === "cached" || incoming.cached === true;
  if (!incomingIsCached) return false;

  const inTs = Date.parse(incoming.researchedAt);
  const exTs = Date.parse(existing.researchedAt);
  const bothValid = Number.isFinite(inTs) && Number.isFinite(exTs);

  if (bothValid && inTs < exTs) return true;

  if (
    existing.methodVersion === CURRENT_METHOD_VERSION &&
    incoming.methodVersion !== CURRENT_METHOD_VERSION
  ) {
    return !(bothValid && inTs > exTs);
  }

  if (existingKind === "live" || existing.cached === false) {
    return !bothValid || inTs <= exTs;
  }

  return false;
}

export function createInitialLookupState<
  TResult extends BoomerResult = BoomerResult,
>(): LookupSlotState<TResult> {
  return {
    latestRequestId: 0,
    latestStartedAt: 0,
    pending: null,
    applied: null,
    networkError: false,
    freshByDomain: {},
  };
}

function recordFreshIfApplicable<TResult extends BoomerResult>(
  freshByDomain: Record<string, FreshLookupEntry<TResult>>,
  result: TResult,
  id: number,
  startedAt: number,
): Record<string, FreshLookupEntry<TResult>> {
  const isFresh = result.cached === false || result.methodVersion === CURRENT_METHOD_VERSION;
  if (!isFresh) return freshByDomain;
  const domain = normalizeLookupDomain(result.company?.domain);
  if (!domain) return freshByDomain;
  const existing = freshByDomain[domain];
  if (existing) {
    const existingTs = Date.parse(existing.result.researchedAt);
    const nextTs = Date.parse(result.researchedAt);
    if (Number.isFinite(existingTs) && Number.isFinite(nextTs) && nextTs < existingTs) {
      return freshByDomain;
    }
    if (
      existing.result.cached === false &&
      result.cached !== false &&
      (!Number.isFinite(nextTs) || !Number.isFinite(existingTs) || nextTs <= existingTs)
    ) {
      return freshByDomain;
    }
    if (
      startedAt < existing.startedAt &&
      existing.result.methodVersion === CURRENT_METHOD_VERSION
    ) {
      return freshByDomain;
    }
  }
  return {
    ...freshByDomain,
    [domain]: { result, startedAt, id },
  };
}

export function applyLookupEvent<TResult extends BoomerResult = BoomerResult>(
  state: LookupSlotState<TResult>,
  action: LookupAction<TResult>,
): {
  state: LookupSlotState<TResult>;
  committedResponse?: LookupResponseLike<TResult>;
  committedKind?: LookupKind;
} {
  switch (action.type) {
    case "start": {
      if (
        action.startedAt < state.latestStartedAt ||
        (action.startedAt === state.latestStartedAt && action.id <= state.latestRequestId)
      ) {
        return { state };
      }
      return {
        state: {
          ...state,
          latestRequestId: action.id,
          latestStartedAt: action.startedAt,
          pending: {
            id: action.id,
            startedAt: action.startedAt,
            kind: action.kind,
            domainHint: action.domainHint,
            label: action.label,
            refreshStale: action.refreshStale,
          },
          applied: null,
          networkError: false,
        },
      };
    }
    case "resolve": {
      const nextFreshByDomain = action.response.ok
        ? recordFreshIfApplicable(
            state.freshByDomain,
            action.response.result,
            action.id,
            action.startedAt,
          )
        : state.freshByDomain;

      if (action.id !== state.latestRequestId || action.startedAt < state.latestStartedAt) {
        return {
          state:
            nextFreshByDomain === state.freshByDomain
              ? state
              : { ...state, freshByDomain: nextFreshByDomain },
        };
      }

      let effectiveResponse = action.response;
      let effectiveKind = action.kind;

      if (effectiveResponse.ok) {
        const domain = normalizeLookupDomain(effectiveResponse.result.company?.domain);
        const rememberedFresh = domain ? nextFreshByDomain[domain] : undefined;
        const rememberedKind: LookupKind = rememberedFresh?.result.cached ? "cached" : "live";
        if (
          rememberedFresh &&
          isStaleCachedReplacement(
            effectiveResponse.result,
            rememberedFresh.result,
            effectiveKind,
            rememberedKind,
          )
        ) {
          effectiveResponse = { ok: true, result: rememberedFresh.result };
          effectiveKind = rememberedKind;
        } else if (
          state.applied?.response.ok &&
          isStaleCachedReplacement(
            effectiveResponse.result,
            state.applied.response.result,
            effectiveKind,
            state.applied.kind,
          )
        ) {
          effectiveResponse = { ok: true, result: state.applied.response.result };
          effectiveKind = state.applied.kind;
        }
      }

      return {
        state: {
          ...state,
          pending: null,
          applied: {
            id: action.id,
            startedAt: action.startedAt,
            kind: effectiveKind,
            response: effectiveResponse,
          },
          networkError: false,
          freshByDomain: nextFreshByDomain,
        },
        committedResponse: effectiveResponse,
        committedKind: effectiveKind,
      };
    }
    case "reject": {
      if (action.id !== state.latestRequestId || action.startedAt < state.latestStartedAt) {
        return { state };
      }
      return {
        state: {
          ...state,
          pending: null,
          applied: null,
          networkError: true,
        },
      };
    }
    case "apply_local": {
      if (
        action.startedAt < state.latestStartedAt ||
        (action.startedAt === state.latestStartedAt && action.id <= state.latestRequestId)
      ) {
        return { state };
      }
      const kind: LookupKind = action.result.cached ? "cached" : "live";
      const nextFreshByDomain = recordFreshIfApplicable(
        state.freshByDomain,
        action.result,
        action.id,
        action.startedAt,
      );
      const response: LookupResponseLike<TResult> = { ok: true, result: action.result };
      return {
        state: {
          ...state,
          latestRequestId: action.id,
          latestStartedAt: action.startedAt,
          pending: null,
          applied: {
            id: action.id,
            startedAt: action.startedAt,
            kind,
            response,
          },
          networkError: false,
          freshByDomain: nextFreshByDomain,
        },
        committedResponse: response,
        committedKind: kind,
      };
    }
    case "clear": {
      if (
        action.startedAt < state.latestStartedAt ||
        (action.startedAt === state.latestStartedAt && action.id <= state.latestRequestId)
      ) {
        return { state };
      }
      return {
        state: {
          ...state,
          latestRequestId: action.id,
          latestStartedAt: action.startedAt,
          pending: null,
          applied: null,
          networkError: false,
        },
      };
    }
  }
}

export function reduceLookupState<TResult extends BoomerResult = BoomerResult>(
  state: LookupSlotState<TResult>,
  action: LookupAction<TResult>,
): LookupSlotState<TResult> {
  return applyLookupEvent(state, action).state;
}

export function useSequencedLookup<TResult extends BoomerResult = BoomerResult>({
  runCached,
  runLive,
  onCommit,
  sharedFreshRef,
}: {
  runCached: (domain: string) => Promise<LookupResponseLike<TResult>>;
  runLive: (
    query: string,
    opts?: { refreshStale?: boolean },
  ) => Promise<LookupResponseLike<TResult>>;
  onCommit?: (response: LookupResponseLike<TResult>, kind: LookupKind) => void;
  sharedFreshRef?: MutableRefObject<Record<string, FreshLookupEntry<TResult>>>;
}) {
  const [state, setState] = useState<LookupSlotState<TResult>>(() => createInitialLookupState());
  const stateRef = useRef<LookupSlotState<TResult>>(state);
  const seqRef = useRef(0);
  const runCachedRef = useRef(runCached);
  const runLiveRef = useRef(runLive);
  const onCommitRef = useRef(onCommit);
  const sharedFreshRefHolder = useRef(sharedFreshRef);

  runCachedRef.current = runCached;
  runLiveRef.current = runLive;
  onCommitRef.current = onCommit;
  sharedFreshRefHolder.current = sharedFreshRef;

  const commitEvent = useCallback((action: LookupAction<TResult>, notifyCommit = true) => {
    const shared = sharedFreshRefHolder.current?.current;
    const baseState = shared
      ? {
          ...stateRef.current,
          freshByDomain: { ...shared, ...stateRef.current.freshByDomain },
        }
      : stateRef.current;
    const outcome = applyLookupEvent(baseState, action);
    stateRef.current = outcome.state;
    if (sharedFreshRefHolder.current) {
      sharedFreshRefHolder.current.current = outcome.state.freshByDomain;
    }
    setState(outcome.state);
    if (notifyCommit && outcome.committedResponse && outcome.committedKind) {
      onCommitRef.current?.(outcome.committedResponse, outcome.committedKind);
    }
    return outcome;
  }, []);

  const nextMeta = useCallback(() => {
    seqRef.current += 1;
    const id = seqRef.current;
    const startedAt = Math.max(Date.now(), stateRef.current.latestStartedAt);
    return { id, startedAt };
  }, []);

  const startCached = useCallback(
    (domain: string) => {
      const domainHint = normalizeLookupDomain(domain) ?? undefined;
      const { id, startedAt } = nextMeta();
      commitEvent({
        type: "start",
        id,
        startedAt,
        kind: "cached",
        domainHint,
        label: domainHint ?? domain.trim(),
      });
      runCachedRef
        .current(domain)
        .then((response) => {
          commitEvent({ type: "resolve", id, startedAt, kind: "cached", response });
        })
        .catch(() => {
          commitEvent({ type: "reject", id, startedAt });
        });
    },
    [commitEvent, nextMeta],
  );

  const startLive = useCallback(
    (query: string, opts?: { refreshStale?: boolean }) => {
      const trimmed = query.trim();
      const domainHint = normalizeLookupDomain(trimmed) ?? undefined;
      const { id, startedAt } = nextMeta();
      commitEvent({
        type: "start",
        id,
        startedAt,
        kind: "live",
        domainHint,
        label: trimmed,
        refreshStale: opts?.refreshStale,
      });
      runLiveRef
        .current(trimmed, opts)
        .then((response) => {
          commitEvent({ type: "resolve", id, startedAt, kind: "live", response });
        })
        .catch(() => {
          commitEvent({ type: "reject", id, startedAt });
        });
    },
    [commitEvent, nextMeta],
  );

  const applyLocal = useCallback(
    (result: TResult, options?: { notifyCommit?: boolean }) => {
      const { id, startedAt } = nextMeta();
      commitEvent({ type: "apply_local", id, startedAt, result }, options?.notifyCommit ?? true);
    },
    [commitEvent, nextMeta],
  );

  const clear = useCallback(() => {
    const { id, startedAt } = nextMeta();
    commitEvent({ type: "clear", id, startedAt });
  }, [commitEvent, nextMeta]);

  const hasDomainLoadedOrPending = useCallback((domain: string) => {
    const norm = normalizeLookupDomain(domain);
    if (!norm) return false;
    const current = stateRef.current;
    if (current.pending?.domainHint === norm) return true;
    if (current.applied?.response.ok) {
      const appliedDomain = normalizeLookupDomain(current.applied.response.result.company?.domain);
      if (appliedDomain === norm) return true;
    }
    return false;
  }, []);

  const getFreshResult = useCallback((domain: string): TResult | null => {
    const norm = normalizeLookupDomain(domain);
    if (!norm) return null;
    const shared = sharedFreshRefHolder.current?.current;
    return stateRef.current.freshByDomain[norm]?.result ?? shared?.[norm]?.result ?? null;
  }, []);

  const response = state.applied?.response;
  const result = response?.ok ? response.result : undefined;

  return {
    response,
    result,
    busy: state.pending !== null,
    pendingLive: state.pending?.kind === "live",
    pendingKind: state.pending?.kind ?? null,
    pendingDomainHint: state.pending?.domainHint ?? null,
    pendingLabel: state.pending?.label,
    isError: state.networkError,
    startCached,
    startLive,
    applyLocal,
    clear,
    hasDomainLoadedOrPending,
    getFreshResult,
  };
}
