const encoder = new TextEncoder();

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length !== 64 || !/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface VerificarFirmaOptions {
  /** Ventana máxima de antigüedad en segundos (por defecto 300 s = 5 min; 0 desactiva ventana). */
  toleranceSeconds?: number;
  /** Timestamp UNIX actual en segundos (útil en tests). */
  nowSeconds?: number;
}

/**
 * Verifica la cabecera `X-IAERP-Signature` (`t=<unix>,v1=<hex>`) en tiempo constante usando Web Crypto.
 * Compatible con Node 20+, Cloudflare Workers, Bun y Deno.
 */
export async function verificarFirmaWebhook(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  secret: string,
  options: VerificarFirmaOptions = {},
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  let tsStr = "";
  let v1 = "";
  for (const part of signatureHeader.split(",")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === "t") tsStr = v;
    else if (k === "v1") v1 = v;
  }
  if (!/^\d+$/.test(tsStr) || !v1) return false;
  const ts = Number(tsStr);
  if (!Number.isSafeInteger(ts) || ts <= 0) return false;

  const tolerance = options.toleranceSeconds ?? 300;
  if (!Number.isFinite(tolerance) || tolerance < 0) return false;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (tolerance > 0 && Math.abs(now - ts) > tolerance) return false;

  const provided = hexToBytes(v1);
  if (!provided) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bodyBytes = typeof rawBody === "string" ? encoder.encode(rawBody) : rawBody;
  const prefix = encoder.encode(`${tsStr}.`);
  const payload = new Uint8Array(prefix.length + bodyBytes.length);
  payload.set(prefix, 0);
  payload.set(bodyBytes, prefix.length);

  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, payload));
  return constantTimeEqual(provided, expected);
}
