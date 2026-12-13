// Configuración independiente de la API de Carga.
// Lee .env (si existe) sin dependencias; las variables de entorno tienen prioridad.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ_SERVICIO = fileURLToPath(new URL('../../', import.meta.url));

function leerEnv(ruta) {
  const salida = {};
  if (!fs.existsSync(ruta)) return salida;
  for (const linea of fs.readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(linea);
    if (m && !linea.trim().startsWith('#')) salida[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return salida;
}

/**
 * Definición oficial de comunidades admitidas por POST /api/carga.
 * Mapea el identificador público del contrato (`comunidad`) al código interno de BD (`CAT`|`CV`|`CAN`).
 */
export const COMUNIDADES = Object.freeze({
  catalunya: {
    comunidad: 'catalunya',
    id: 'CAT',
    nombre: 'Catalunya',
    formatosAdmitidos: ['xml'],
    formatoPorDefecto: 'xml',
    envWrapper: 'WRAPPER_CATALUNYA_URL',
    wrapperPorDefecto: 'http://wrapper-catalunya:3003',
  },
  comunitat_valenciana: {
    comunidad: 'comunitat_valenciana',
    id: 'CV',
    nombre: 'Comunitat Valenciana',
    formatosAdmitidos: ['csv'],
    formatoPorDefecto: 'csv',
    envWrapper: 'WRAPPER_VALENCIANA_URL',
    wrapperPorDefecto: 'http://wrapper-valenciana:3004',
  },
  canarias: {
    comunidad: 'canarias',
    id: 'CAN',
    nombre: 'Canarias',
    formatosAdmitidos: ['json'],
    formatoPorDefecto: 'json',
    envWrapper: 'WRAPPER_CANARIAS_URL',
    wrapperPorDefecto: 'http://wrapper-canarias:3005',
  },
});

export function cargarConfig(env = process.env) {
  const fichero = leerEnv(path.join(RAIZ_SERVICIO, '.env'));
  const valor = nombre => (env[nombre] ?? fichero[nombre] ?? '').trim();

  return {
    puerto: Number(valor('PORT') || 3001),
    host: valor('HOST') || '0.0.0.0',
    supabaseUrl: valor('SUPABASE_URL').replace(/\/+$/, ''),
    supabaseClave: valor('SUPABASE_SERVICE_ROLE_KEY'),
    wrappers: {
      catalunya: (valor('WRAPPER_CATALUNYA_URL') || COMUNIDADES.catalunya.wrapperPorDefecto).replace(/\/+$/, ''),
      comunitat_valenciana: (valor('WRAPPER_VALENCIANA_URL') || COMUNIDADES.comunitat_valenciana.wrapperPorDefecto).replace(/\/+$/, ''),
      canarias: (valor('WRAPPER_CANARIAS_URL') || COMUNIDADES.canarias.wrapperPorDefecto).replace(/\/+$/, ''),
    },
    wrapperTimeoutMs: Number(valor('WRAPPER_TIMEOUT_MS') || 60000),
    dirSalida: path.resolve(RAIZ_SERVICIO, valor('OUTPUT_DIR') || 'output/entrega'),
    guardarEntregaTxt: valor('GUARDAR_ENTREGA_TXT') !== '0',
    maxBytes: Number(valor('MAX_BYTES') || 10 * 1024 * 1024),
    geocodificarLocalizacion: valor('GEOCODIFICAR_LOCALIZACION') === '1',
    geminiApiKey: valor('GEMINI_API_KEY'),
    corsOrigin: valor('CORS_ORIGIN') || '*',
  };
}
