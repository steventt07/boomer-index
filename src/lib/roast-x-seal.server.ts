// Encrypts what we keep for the X sign-in, so the database alone is no use to anyone.
// AES-256-GCM. The key comes from X_CLIENT_SECRET, so a new secret makes old values unreadable.

const VERSION = "v1";
/** Bound into each value, so one can never be passed off as another. */
export type SealedField = "access" | "refresh" | "verifier";

const bytes = (text: string) => new TextEncoder().encode(text);

export const toBase64Url = (data: Uint8Array): string =>
  btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export const randomToken = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

export const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(text)));

async function keyFrom(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", bytes(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: bytes("boomerindex:x") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function seal(plain: string, field: SealedField, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bytes(field) },
    await keyFrom(secret),
    bytes(plain),
  );
  return [VERSION, toBase64Url(iv), toBase64Url(new Uint8Array(sealed))].join(".");
}

/** Null when it was changed, belongs to another field, or was sealed with another secret. */
export async function unseal(
  sealed: string,
  field: SealedField,
  secret: string,
): Promise<string | null> {
  const [version, iv, data, ...rest] = sealed.split(".");
  if (version !== VERSION || !iv || !data || rest.length) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(iv), additionalData: bytes(field) },
      await keyFrom(secret),
      fromBase64Url(data),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
