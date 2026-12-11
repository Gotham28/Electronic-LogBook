export type DraftCryptoKey = Awaited<ReturnType<typeof globalThis.crypto.subtle.importKey>>;

export interface DraftCipherMeta {
  id: string;
  ownerUserId: number;
}

export interface EncryptedDraft {
  iv: string;
  ciphertext: string;
}

const AES_GCM_TAG_LENGTH_BITS = 128;
const DRAFT_KEY_BYTE_LENGTH = 32;
const DRAFT_IV_BYTE_LENGTH = 12;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64Url(base64url: string) {
  if (typeof base64url !== "string" || base64url.length === 0) {
    throw new Error("Invalid draft key");
  }
  const unpadded = base64url.replace(/=+$/, "");
  if (!/^[A-Za-z0-9_-]+$/.test(unpadded) || unpadded.length % 4 === 1) {
    throw new Error("Invalid draft key");
  }
  const base64 = unpadded.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  return base64ToBytes(base64 + padding);
}

function encodeAdditionalData(meta: DraftCipherMeta) {
  return new TextEncoder().encode(`${meta.id}:${meta.ownerUserId}`);
}

/** Imports a 32-byte base64url server key as a non-extractable AES-GCM key. */
export async function importDraftKey(base64urlKey: string): Promise<DraftCryptoKey> {
  const keyBytes = decodeBase64Url(base64urlKey);
  if (keyBytes.byteLength !== DRAFT_KEY_BYTE_LENGTH) {
    throw new Error("Invalid draft key length");
  }
  return globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypts a JSON-serializable draft payload with a random 12-byte IV and owner AAD. */
export async function encryptDraft(
  key: DraftCryptoKey,
  payload: unknown,
  meta: DraftCipherMeta,
): Promise<EncryptedDraft> {
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) {
    throw new Error("Draft payload is not serializable");
  }
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(DRAFT_IV_BYTE_LENGTH));
  const plaintext = new TextEncoder().encode(serialized);
  const additionalData = encodeAdditionalData(meta);
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: AES_GCM_TAG_LENGTH_BITS },
    key,
    plaintext,
  );
  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

/** Decrypts and parses a draft record, failing if the key, record id, owner, or bytes differ. */
export async function decryptDraft<T = unknown>(
  key: DraftCryptoKey,
  record: EncryptedDraft,
  meta: DraftCipherMeta,
): Promise<T> {
  const iv = base64ToBytes(record.iv);
  if (iv.byteLength !== DRAFT_IV_BYTE_LENGTH) {
    throw new Error("Invalid draft IV");
  }
  const ciphertext = base64ToBytes(record.ciphertext);
  const additionalData = encodeAdditionalData(meta);
  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: AES_GCM_TAG_LENGTH_BITS },
    key,
    ciphertext,
  );
  const json = new TextDecoder().decode(decrypted);
  return JSON.parse(json) as T;
}
