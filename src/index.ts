import { IaErpApiError, type ProblemDetails } from "./errors.js";
export { IaErpApiError, type ProblemDetails } from "./errors.js";
export { verificarFirmaWebhook, type VerificarFirmaOptions } from "./webhooks.js";

export type TipoDTE = 33 | 34 | 39 | 41 | 52 | 56 | 61;
export type ModoAPI = "live" | "test";
export type FormatoPDF = "carta" | "termico_80mm";
export type WebhookEvento = "dte.emitido" | "dte.estado_actualizado";

export interface ReceptorInput {
  rut?: string;
  razon_social?: string;
  giro?: string;
  direccion?: string;
  comuna?: string;
  ciudad?: string;
  email?: string;
}

export interface ItemInput {
  nombre: string;
  cantidad: number;
  precio_unitario: number;
  sku?: string;
}

export interface ReferenciaInput {
  tipo_documento_ref: string;
  folio_ref: string;
  fecha_ref: string;
  razon_ref: string;
  codigo_ref: 1 | 2 | 3;
}

export interface EmitirDTEInput {
  tipo_dte: TipoDTE;
  forma_pago?: 1 | 2 | 3;
  precios_incluyen_iva?: boolean;
  referencia_externa?: string;
  observaciones?: string;
  perfil_emision_id?: string;
  despacho?: number;
  receptor?: ReceptorInput;
  items: ItemInput[];
  referencias?: ReferenciaInput[];
}

export interface DocumentoDTE {
  id: string;
  modo: ModoAPI;
  rut_emisor: string;
  tipo_dte: number;
  folio: number;
  fecha_emision: string;
  monto_neto: number;
  monto_iva: number;
  monto_exento: number;
  monto_total: number;
  estado_sii: string;
  track_id?: string;
  receptor_rut?: string;
  receptor_nombre?: string;
  referencia_externa?: string;
  pdf_url: string;
  xml_url: string;
  creado_en: string;
}

export interface DocumentoDetalle extends DocumentoDTE {
  estado_actualizado?: boolean;
  detalle_sii?: Record<string, unknown>;
}

export interface EmitirDTEResult {
  documento: DocumentoDTE;
  replayed: boolean;
  requestId: string | null;
  quotaLimit: number | null;
  quotaRemaining: number | null;
}

export interface ListarDTEsParams {
  tipo_dte?: TipoDTE;
  referencia_externa?: string;
  desde?: string;
  hasta?: string;
  limit?: number;
  cursor?: string;
}

export interface ListarDTEsResponse {
  documentos: DocumentoDTE[];
  has_more: boolean;
  next_cursor?: string;
}

export interface WebhookResumen {
  id: string;
  modo: ModoAPI;
  url: string;
  eventos: WebhookEvento[];
  descripcion?: string;
  creado_en: string;
}

export interface WebhookCreado extends WebhookResumen {
  secret: string;
}

export interface ProbarWebhookResponse {
  delivery_id: string;
  evento: string;
  entregado: boolean;
  status_code: number;
  detalle?: string;
}

export interface IaErpClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const RE_IDEM = /^[A-Za-z0-9_:.-]{8,128}$/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitteredBackoffMs(attempt: number, baseMs: number): number {
  const raw = baseMs * 2 ** (attempt - 1);
  return Math.round(raw * (0.8 + Math.random() * 0.4));
}

function decodeXmlBytes(bytes: Uint8Array, contentType: string | null): string {
  const ct = (contentType ?? "").toLowerCase();
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 256)).toLowerCase();
  if (ct.includes("iso-8859-1") || ct.includes("latin1") || head.includes("iso-8859-1") || head.includes("latin1")) {
    return new TextDecoder("iso-8859-1").decode(bytes);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export class IaErpClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: IaErpClientOptions) {
    const key = options.apiKey?.trim();
    if (!key || key.length < 24 || /[\r\n]/.test(key) || (!key.startsWith("sk_live_") && !key.startsWith("sk_test_"))) {
      throw new Error("apiKey inválida (debe comenzar con sk_live_ o sk_test_ y tener al menos 24 caracteres)");
    }
    const base = (options.baseUrl ?? "https://dte.ia-erp.cl").trim().replace(/\/+$/, "");
    const parsed = new URL(base);
    const isLocalHttp = parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    if (parsed.protocol !== "https:" && !isLocalHttp) {
      throw new Error("baseUrl debe usar HTTPS (o HTTP sólo en localhost)");
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("baseUrl no puede contener credenciales, query ni fragmento");
    }
    const timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error("timeoutMs debe ser un número positivo finito");
    }
    this.apiKey = key;
    this.baseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
    this.maxRetries = Math.max(0, Math.min(options.maxRetries ?? 2, 5));
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private async requestRaw(
    method: string,
    path: string,
    opts: { body?: unknown; headers?: Record<string, string>; accept?: string; retryable?: boolean } = {},
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    const canRetry = opts.retryable ?? (method === "GET" || Boolean(opts.headers?.["Idempotency-Key"]));
    const maxAttempts = canRetry ? this.maxRetries + 1 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: opts.accept ?? "application/json",
        ...opts.headers,
      };
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";

      let resp: Response;
      try {
        resp = await this.fetchImpl(url, {
          method,
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          redirect: "error",
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        if (attempt < maxAttempts) {
          await sleep(jitteredBackoffMs(attempt, 250));
          continue;
        }
        throw err;
      }

      if (RETRYABLE_STATUS.has(resp.status) && attempt < maxAttempts) {
        const retryAfter = Number.parseInt(resp.headers.get("Retry-After") ?? "", 10);
        await resp.body?.cancel().catch(() => {});
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 10_000) : jitteredBackoffMs(attempt, 300);
        await sleep(waitMs);
        continue;
      }

      if (!resp.ok) {
        const requestId = resp.headers.get("X-Request-ID");
        let problem: ProblemDetails = {};
        try {
          problem = (await resp.json()) as ProblemDetails;
        } catch {
          // respuesta no JSON
        }
        throw new IaErpApiError(resp.status, problem, requestId);
      }
      return resp;
    }
    throw new Error("Reintentos agotados");
  }

  readonly dte = {
    emitir: async (input: EmitirDTEInput, options: { idempotencyKey: string }): Promise<EmitirDTEResult> => {
      const key = options.idempotencyKey?.trim();
      if (!key || !RE_IDEM.test(key)) {
        throw new Error("idempotencyKey inválido (debe cumplir ^[A-Za-z0-9_:.-]{8,128}$)");
      }
      const resp = await this.requestRaw("POST", "/v1/dte", {
        body: input,
        headers: { "Idempotency-Key": key },
        retryable: true,
      });
      const documento = (await resp.json()) as DocumentoDTE;
      const qLim = Number.parseInt(resp.headers.get("X-Quota-Limit") ?? "", 10);
      const qRem = Number.parseInt(resp.headers.get("X-Quota-Remaining") ?? "", 10);
      return {
        documento,
        replayed: resp.headers.get("Idempotent-Replayed") === "true",
        requestId: resp.headers.get("X-Request-ID"),
        quotaLimit: Number.isFinite(qLim) ? qLim : null,
        quotaRemaining: Number.isFinite(qRem) ? qRem : null,
      };
    },

    obtener: async (id: string, options: { refrescar?: boolean } = {}): Promise<DocumentoDetalle> => {
      const cleanId = id?.trim();
      if (!cleanId) throw new Error("id es obligatorio");
      const q = options.refrescar === false ? "?refrescar=false" : "";
      const resp = await this.requestRaw("GET", `/v1/dte/${encodeURIComponent(cleanId)}${q}`);
      return (await resp.json()) as DocumentoDetalle;
    },

    listar: async (params: ListarDTEsParams = {}): Promise<ListarDTEsResponse> => {
      const sp = new URLSearchParams();
      if (params.tipo_dte !== undefined) sp.set("tipo_dte", String(params.tipo_dte));
      if (params.referencia_externa) sp.set("referencia_externa", params.referencia_externa);
      if (params.desde) sp.set("desde", params.desde);
      if (params.hasta) sp.set("hasta", params.hasta);
      if (params.limit !== undefined) sp.set("limit", String(params.limit));
      if (params.cursor) sp.set("cursor", params.cursor);
      const qs = sp.toString();
      const resp = await this.requestRaw("GET", `/v1/dte${qs ? `?${qs}` : ""}`);
      return (await resp.json()) as ListarDTEsResponse;
    },

    pdf: async (id: string, options: { cedible?: boolean; formato?: FormatoPDF } = {}): Promise<Uint8Array> => {
      const cleanId = id?.trim();
      if (!cleanId) throw new Error("id es obligatorio");
      const sp = new URLSearchParams();
      if (options.cedible) sp.set("cedible", "true");
      if (options.formato) sp.set("formato", options.formato);
      const qs = sp.toString();
      const resp = await this.requestRaw("GET", `/v1/dte/${encodeURIComponent(cleanId)}/pdf${qs ? `?${qs}` : ""}`, {
        accept: "application/pdf",
      });
      return new Uint8Array(await resp.arrayBuffer());
    },

    xml: async (id: string): Promise<string> => {
      const cleanId = id?.trim();
      if (!cleanId) throw new Error("id es obligatorio");
      const resp = await this.requestRaw("GET", `/v1/dte/${encodeURIComponent(cleanId)}/xml`, {
        accept: "application/xml",
      });
      return decodeXmlBytes(new Uint8Array(await resp.arrayBuffer()), resp.headers.get("Content-Type"));
    },
  };

  readonly contribuyente = {
    consultar: async (rut: string): Promise<Record<string, unknown>> => {
      const resp = await this.requestRaw("GET", `/v1/contribuyente/${encodeURIComponent(rut)}`);
      return (await resp.json()) as Record<string, unknown>;
    },
  };

  readonly empresa = {
    folios: async (): Promise<Record<string, unknown>> => {
      const resp = await this.requestRaw("GET", "/v1/empresa/folios");
      return (await resp.json()) as Record<string, unknown>;
    },
    perfilesEmision: async (): Promise<unknown> => {
      const resp = await this.requestRaw("GET", "/v1/empresa/perfiles-emision");
      return resp.json();
    },
  };

  readonly webhooks = {
    crear: async (input: { url: string; eventos?: WebhookEvento[]; descripcion?: string }): Promise<WebhookCreado> => {
      const resp = await this.requestRaw("POST", "/v1/webhooks", { body: input, retryable: false });
      return (await resp.json()) as WebhookCreado;
    },
    listar: async (): Promise<WebhookResumen[]> => {
      const resp = await this.requestRaw("GET", "/v1/webhooks");
      const data = (await resp.json()) as { webhooks: WebhookResumen[] };
      return data.webhooks;
    },
    eliminar: async (id: string): Promise<{ ok: boolean; eliminado: string }> => {
      const resp = await this.requestRaw("DELETE", `/v1/webhooks/${encodeURIComponent(id)}`, { retryable: false });
      return (await resp.json()) as { ok: boolean; eliminado: string };
    },
    probar: async (id: string): Promise<ProbarWebhookResponse> => {
      const resp = await this.requestRaw("POST", `/v1/webhooks/${encodeURIComponent(id)}/test`, { retryable: false });
      return (await resp.json()) as ProbarWebhookResponse;
    },
  };
}
