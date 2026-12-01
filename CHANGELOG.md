# Changelog

Todos los cambios relevantes de `@ia-erp/dte` se documentan en este archivo.
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-12-01

### Cambiado
- Incluye `CHANGELOG.md` dentro del paquete npm y valida la publicación automatizada con npm Provenance (OIDC Trusted Publishing).

## [1.0.0] - 2026-12-01

### Agregado
- Cliente oficial `IaErpClient` con cero dependencias externas (Node 20+, Bun, Deno y runtimes estándar Web Fetch/Web Crypto).
- Emisión idempotente de DTE (`client.dte.emitir`) con reintentos automáticos en `429`/`5xx` preservando `Idempotency-Key`.
- Consulta y listado paginado de documentos (`client.dte.obtener`, `client.dte.listar`).
- Descarga de PDF carta, PDF cedible, **PDF térmico 80 mm POS** (`formato: "termico_80mm"`) y XML firmado con soporte `ISO-8859-1`.
- Consulta de contribuyentes SII (`client.contribuyente.consultar`), folios disponibles (`client.empresa.folios`) y perfiles de emisión (`client.empresa.perfilesEmision`).
- Gestión completa de webhooks (`client.webhooks.*`) y verificación de firma HMAC-SHA256 en tiempo constante (`verificarFirmaWebhook`).
- Errores tipados RFC 9457 (`IaErpApiError`).
