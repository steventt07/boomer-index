// Coming back from X. X puts its answer in the address of /mod: ?code and ?state, or ?error.

export type XReturn = { state: string; code: string | null; error: string | null };
declare global {
  interface Window {
    __xReturn?: XReturn;
  }
}

/**
 * Runs in the head of /mod, before any other script. It takes the answer out of the address at once,
 * because the code is a secret and because our own sign-in would take ?code and ?error for its own.
 * The answer waits here, in memory only, until we know who is signed in.
 */
export const X_RETURN_SCRIPT = `(function(){var u=new URL(location.href),q=u.searchParams,s=q.get("state"),c=q.get("code"),e=q.get("error");if(!s||!(c||e))return;window.__xReturn={state:s,code:c,error:e};["state","code","error","error_description"].forEach(function(k){q.delete(k)});history.replaceState(history.state,"",u.pathname+u.search+u.hash)})();`;

/** Hands the answer over once. */
export function takeXReturn(): XReturn | null {
  const answer = window.__xReturn ?? null;
  delete window.__xReturn;
  return answer;
}

/** Only ever to X's own sign-in page. */
export function goToX(url: string) {
  if (new URL(url).origin !== "https://x.com") throw new Error("Not X");
  window.location.assign(url);
}
