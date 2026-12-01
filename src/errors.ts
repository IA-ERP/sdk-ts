export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  code?: string;
  detail?: string;
  instance?: string;
  errors?: Array<{ message: string; location?: string; value?: unknown }>;
}

/** Error tipado RFC 9457 devuelto por la API Pública de DTE de IA ERP. */
export class IaErpApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly type: string;
  readonly requestId: string | null;
  readonly errors?: ProblemDetails["errors"];

  constructor(status: number, problem: ProblemDetails, requestId: string | null) {
    const code = problem.code ?? `http_${status}`;
    const title = problem.title ?? `HTTP ${status}`;
    const detail = problem.detail ?? title;
    super(`[${status} ${code}] ${detail}`);
    this.name = "IaErpApiError";
    this.status = status;
    this.code = code;
    this.title = title;
    this.detail = detail;
    this.type = problem.type ?? `urn:ia-erp:api:${code}`;
    this.requestId = requestId;
    this.errors = problem.errors;
  }
}
