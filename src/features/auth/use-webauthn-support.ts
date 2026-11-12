import { useSyncExternalStore } from "react";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";

const subscribe = () => () => {};

/**
 * Whether this browser can use passkeys. `onServer` is what the server render
 * (and the first client render) assumes before the browser is checked.
 */
export function useWebAuthnSupport(onServer: boolean): boolean {
  return useSyncExternalStore(subscribe, browserSupportsWebAuthn, () => onServer);
}
