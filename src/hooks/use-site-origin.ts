import { useSyncExternalStore } from "react";
import { SITE_URL } from "@/lib/site";

// The origin is fixed for the lifetime of a document. Hydrate with the SSR
// value first, then use the preview's origin for interactive requests.
const subscribe = () => () => {};
const origin = () => window.location.origin;
const serverOrigin = () => SITE_URL;
export const useSiteOrigin = () => useSyncExternalStore(subscribe, origin, serverOrigin);
