// Servidor HTTP independiente de la API Carga (sin dependencias externas).
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig } from './config/config.mjs';
import { AlmacenMemoria, ErrorAlmacen } from './repositories/almacen-memoria.mjs';
import { AlmacenSupabase } from './repositories/almacen-supabase.mjs';
import { ErrorPeticion } from './services/multipart.service.mjs';
import { ErrorWrapper } from './services/wrapper.client.mjs';
import { crearControladorCarga } from './controllers/carga.controller.mjs';
import { despacharRuta } from './routes/carga.routes.mjs';

const ESTADO_HTTP_ALMACEN = {
  FUENTE_YA_CARGADA: 409,
  SIN_CONEXION: 502,
  ESQUEMA_NO_INSTALADO: 500,
  CLAVE_NO_VALIDA: 500,
  ERROR_ALMACEN: 502,
};

export function crearAlmacen(config) {
  return config.supabaseUrl && config.supabaseClave
    ? new AlmacenSupabase({ url: config.supabaseUrl, clave: config.supabaseClave })
    : new AlmacenMemoria();
}

export function crearServidorCarga(config, { almacen = crearAlmacen(config), fetchFn = fetch } = {}) {
  const controlador = crearControladorCarga({ config, almacen, fetchFn });

  const cabecerasBase = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': config.corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Confirmar',
  };

  const enviar = (res, estado, cuerpo) => {
    res.writeHead(estado, cabecerasBase);
    res.end(JSON.stringify(cuerpo));
  };

  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cabecerasBase);
      return res.end();
    }

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      await despacharRuta(req, res, url.pathname, controlador, (estado, cuerpo) => enviar(res, estado, cuerpo));
    } catch (e) {
      if (e instanceof ErrorPeticion) {
        return enviar(res, e.estadoHttp, {
          success: false,
          error: { codigo: e.codigo, mensaje: e.message },
        });
      }
      if (e instanceof ErrorWrapper) {
        return enviar(res, e.estadoHttp, {
          success: false,
          error: { codigo: e.codigo, mensaje: e.message },
        });
      }
      if (e instanceof ErrorAlmacen) {
        return enviar(res, ESTADO_HTTP_ALMACEN[e.codigo] ?? 500, {
          success: false,
          error: { codigo: e.codigo, mensaje: e.message },
        });
      }
      console.error('[api-carga] Error interno:', e);
      return enviar(res, 500, {
        success: false,
        error: { codigo: 'ERROR_INTERNO', mensaje: 'Error interno del servidor.' },
      });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = cargarConfig();
  const almacen = crearAlmacen(config);
  const servidor = crearServidorCarga(config, { almacen });
  servidor.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? `El puerto ${config.puerto} está ocupado.` : e.message);
    process.exitCode = 1;
  });
  servidor.listen(config.puerto, config.host, () => {
    console.log(`API Carga escuchando en http://${config.host}:${config.puerto}`);
    console.log(
      almacen.tipo === 'supabase'
        ? `Almacén: Supabase (${config.supabaseUrl})`
        : 'Almacén: EN MEMORIA (faltan SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY).',
    );
  });
}
