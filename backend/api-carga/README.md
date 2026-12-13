# API Carga (`backend/api-carga`)

Servicio independiente encargado de coordinar la importación de entidades ONGD, delegando únicamente el parseo técnico del archivo en los tres Wrappers y centralizando toda la lógica de negocio, validaciones, informes y persistencia en PostgreSQL/Supabase.

## Estructura

```text
backend/api-carga/
├── src/
│   ├── config/          # Configuración por variables de entorno / .env
│   ├── controllers/     # Controladores HTTP
│   ├── repositories/    # Persistencia (Supabase RPC y memoria para pruebas)
│   ├── routes/          # Definición de endpoints
│   ├── services/        # Orquestación, cliente de wrappers, multipart, validación e informes
│   ├── transformations/ # Transformaciones por comunidad y utilidades compartidas
│   └── server.mjs       # Punto de entrada HTTP independiente
├── tests/               # Pruebas unitarias y de integración con wrappers simulados
├── .env.example
├── Dockerfile
└── package.json
```

## Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/health` | Estado del servicio y tipo de almacén (`supabase` o `memoria`). |
| `GET` | `/api/fuentes` | Lista de comunidades admitidas, formatos y URLs de wrapper configuradas. |
| `GET` | `/api/almacen/estado` | Estado actual del almacén (fuentes cargadas y totales). |
| `POST` | `/api/carga` | Importa **un archivo** (`multipart/form-data`). |
| `DELETE` | `/api/almacen` | Borra el almacén (requiere cabecera `X-Confirmar: borrar`). |

### `POST /api/carga`

Parámetros `multipart/form-data`:

- `comunidad`: `catalunya` | `comunitat_valenciana` | `canarias`
- `tipo_archivo`: `xml` (Catalunya), `csv` (Comunitat Valenciana), `json` (Canarias)
- `archivo`: fichero original

Respuesta `200 OK`:

```json
{
  "success": true,
  "mensaje": "Proceso de carga finalizado: ...",
  "fuente": "CAT",
  "comunidad": "catalunya",
  "subida": { "entidades": 1, "localidades": 1, "provincias": 1, "localidades_con_nombre_distinto": 0 },
  "archivos": { "datos": "...", "informe": "..." },
  "informe": {
    "fuente": "Catalunya",
    "resumen": {},
    "rechazados": [],
    "duplicados": [],
    "reparados": [],
    "avisos": [],
    "sin_dato_en_origen": {}
  }
}
```

## Contrato que espera de cada Wrapper

`POST {WRAPPER_URL}/api/procesar` (`multipart/form-data` con `tipo_archivo` y `archivo`):

- **200 OK:** `{ "success": true, "total_registros": N, "registros": [...], "errores_lectura": [{ "fila": 7, "mensaje": "..." }] }`
- **422 Unprocessable Entity:** `{ "success": false, "error": { "codigo": "ESTRUCTURA_NO_VALIDA", "mensaje": "..." } }`

## Ejecución local

```bash
cd backend/api-carga
npm start
```

## Pruebas

```bash
cd backend/api-carga
npm test
```
