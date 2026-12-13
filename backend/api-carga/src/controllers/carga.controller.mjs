// Controladores HTTP de la API Carga.
import { leerCargaMultipart } from '../services/multipart.service.mjs';
import { describirFuentes, ejecutarCarga } from '../services/carga.service.mjs';

export function crearControladorCarga({ config, almacen, fetchFn = fetch }) {
  return {
    health(_req, _res, enviar) {
      enviar(200, { success: true, servicio: 'api-carga', almacen: almacen.tipo });
    },

    fuentes(_req, _res, enviar) {
      enviar(200, { success: true, fuentes: describirFuentes(config) });
    },

    async estadoAlmacen(_req, _res, enviar) {
      enviar(200, await almacen.estado());
    },

    async cargar(req, _res, enviar) {
      const { comunidad, tipoArchivo, archivo } = await leerCargaMultipart(req, config.maxBytes);
      const resultado = await ejecutarCarga({
        almacen,
        config,
        comunidad,
        tipoArchivo,
        archivo,
        fetchFn,
      });
      enviar(resultado.estadoHttp, resultado.cuerpo);
    },

    async borrarAlmacen(req, _res, enviar) {
      if (req.headers['x-confirmar'] !== 'borrar') {
        return enviar(400, {
          success: false,
          error: { codigo: 'CONFIRMACION_REQUERIDA', mensaje: 'Falta la cabecera X-Confirmar: borrar.' },
        });
      }
      enviar(200, {
        success: true,
        borrado: await almacen.borrar(),
        estado: await almacen.estado(),
      });
    },
  };
}
