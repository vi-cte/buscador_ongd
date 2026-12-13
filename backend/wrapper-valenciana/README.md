# Wrapper Comunitat Valenciana (`backend/wrapper-valenciana`)

Espacio reservado para el Wrapper independiente de la Comunitat Valenciana (puerto previsto: `3004`).
No diseñado en esta reestructuración; pendiente de implementación por la persona responsable.

Contrato esperado por `api-carga`:
- Endpoint: `POST /api/procesar` (`multipart/form-data` con `tipo_archivo` y `archivo`).
- Respuesta `200 OK`: `{ "success": true, "total_registros": N, "registros": [...], "errores_lectura": [...] }`
- Respuesta `422`: `{ "success": false, "error": { "codigo": "ESTRUCTURA_NO_VALIDA", "mensaje": "..." } }`
