import assert from "node:assert/strict";
import test from "node:test";
import { IaErpApiError, IaErpClient, verificarFirmaWebhook } from "../dist/index.js";

const TEST_KEY = ["sk", "test", "fixture_0000000000000000"].join("_");

test("emitir DTE reintenta 503 preservando Idempotency-Key y parsea headers", async () => {
  let calls = 0;
  const seenKeys = [];
  const client = new IaErpClient({
    apiKey: TEST_KEY,
    maxRetries: 2,
    fetch: async (_url, init) => {
      calls++;
      seenKeys.push(new Headers(init?.headers).get("Idempotency-Key"));
      if (calls === 1) {
        return new Response(JSON.stringify({ code: "upstream_unavailable", detail: "retry" }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          id: "doc-1",
          modo: "test",
          rut_emisor: "76123456-0",
          tipo_dte: 39,
          folio: 1001,
          fecha_emision: "2026-12-01",
          monto_neto: 10000,
          monto_iva: 1900,
          monto_exento: 0,
          monto_total: 11900,
          estado_sii: "aceptado",
          pdf_url: "https://dte.ia-erp.cl/v1/dte/doc-1/pdf",
          xml_url: "https://dte.ia-erp.cl/v1/dte/doc-1/xml",
          creado_en: "2026-12-01T12:00:00Z",
        }),
        {
          status: 201,
          headers: {
            "X-Request-ID": "req-abc",
            "X-Quota-Limit": "1000",
            "X-Quota-Remaining": "999",
            "Idempotent-Replayed": "false",
          },
        },
      );
    },
  });

  const res = await client.dte.emitir(
    { tipo_dte: 39, items: [{ nombre: "Producto", cantidad: 1, precio_unitario: 11900 }] },
    { idempotencyKey: "ORD-2026-0001" },
  );
  assert.equal(calls, 2);
  assert.deepEqual(seenKeys, ["ORD-2026-0001", "ORD-2026-0001"]);
  assert.equal(res.documento.folio, 1001);
  assert.equal(res.quotaRemaining, 999);
  assert.equal(res.requestId, "req-abc");
});

test("pdf térmico 80mm envía formato=termico_80mm y RFC 9457 produce IaErpApiError", async () => {
  let requestedUrl = "";
  const client = new IaErpClient({
    apiKey: TEST_KEY,
    fetch: async (url) => {
      requestedUrl = String(url);
      if (requestedUrl.includes("/pdf")) {
        return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), { status: 200 });
      }
      return new Response(
        JSON.stringify({ type: "urn:ia-erp:api:rut_invalido", code: "rut_invalido", title: "RUT inválido", status: 422, detail: "RUT malformado" }),
        { status: 422, headers: { "X-Request-ID": "req-err" } },
      );
    },
  });

  const pdf = await client.dte.pdf("doc-1", { formato: "termico_80mm" });
  assert.equal(requestedUrl, "https://dte.ia-erp.cl/v1/dte/doc-1/pdf?formato=termico_80mm");
  assert.equal(new TextDecoder().decode(pdf), "%PDF-");

  await assert.rejects(
    client.contribuyente.consultar("bad"),
    (err) => err instanceof IaErpApiError && err.status === 422 && err.code === "rut_invalido" && err.requestId === "req-err",
  );
});

test("verificarFirmaWebhook valida HMAC-SHA256 y rechaza firma inválida o expirada", async () => {
  const secret = "whsec_demo_secret_123456";
  const body = '{"evento":"dte.emitido","datos":{"folio":123}}';
  const ts = 1796131000;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sigBytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${ts}.${body}`)));
  const hex = [...sigBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  const header = `t=${ts},v1=${hex}`;

  assert.equal(await verificarFirmaWebhook(body, header, secret, { nowSeconds: ts + 10 }), true);
  assert.equal(await verificarFirmaWebhook(body, header, "whsec_wrong", { nowSeconds: ts + 10 }), false);
  assert.equal(await verificarFirmaWebhook(body, header, secret, { nowSeconds: ts + 600, toleranceSeconds: 300 }), false);
  assert.equal(await verificarFirmaWebhook(body, `t=${ts}.extra,v1=${hex}`, secret, { nowSeconds: ts + 10 }), false);
  assert.equal(await verificarFirmaWebhook(body, header, secret, { nowSeconds: ts + 10, toleranceSeconds: -1 }), false);
  assert.throws(() => new IaErpClient({ apiKey: TEST_KEY, baseUrl: "ftp://localhost/x" }));
});
