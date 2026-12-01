# `@ia-erp/dte` — SDK oficial TypeScript / JavaScript

SDK oficial con **cero dependencias** para la [API Pública de DTE de IA ERP](https://docs.ia-erp.cl) (SII de Chile). Compatible con **Node 20+**, **Cloudflare Workers**, **Bun** y **Deno**.

- Emisión idempotente de Boletas (39/41), Facturas (33/34), Guías (52) y NC/ND (61/56)
- Sandbox sin tocar el SII (`sk_test_`) y producción (`sk_live_`) con el mismo código
- Descarga de PDF carta, PDF cedible, **PDF térmico 80 mm POS** (con timbre PDF417) y XML firmado
- Reintentos automáticos en `429`/`5xx` preservando el mismo `Idempotency-Key`
- Errores tipados RFC 9457 (`IaErpApiError`)
- Verificación de firma HMAC-SHA256 de webhooks en tiempo constante (`verificarFirmaWebhook`)

## Instalación

```bash
npm install github:IA-ERP/sdk-ts
```

## Inicio rápido

```ts
import { IaErpClient, IaErpApiError } from "@ia-erp/dte";

const client = new IaErpClient({
  apiKey: process.env.IAERP_DTE_API_KEY!, // sk_test_... o sk_live_...
});

const { documento, replayed } = await client.dte.emitir(
  {
    tipo_dte: 39,
    precios_incluyen_iva: true,
    referencia_externa: "ORD-2026-00481",
    items: [{ nombre: "Suscripción mensual", cantidad: 1, precio_unitario: 19990 }],
  },
  { idempotencyKey: "ORD-2026-00481" },
);

// PDF carta o ticket térmico 80 mm para impresora POS
const pdfTermico = await client.dte.pdf(documento.id, { formato: "termico_80mm" });
```

## Verificar webhooks firmados (HMAC-SHA256)

```ts
import { verificarFirmaWebhook } from "@ia-erp/dte";

const valido = await verificarFirmaWebhook(
  rawBody,
  request.headers.get("X-IAERP-Signature"),
  process.env.IAERP_WEBHOOK_SECRET!, // whsec_...
);
```

## Enlaces

- Documentación: [docs.ia-erp.cl](https://docs.ia-erp.cl)
- Especificación OpenAPI 3.1: [dte.ia-erp.cl/openapi.json](https://dte.ia-erp.cl/openapi.json)
- Estado del servicio: [status.ia-erp.cl](https://status.ia-erp.cl)
