// Servicio coordinador de la API Carga.
// Flujo por petición (1 archivo independiente):
//   1. Validar comunidad y tipo_archivo
//   2. Comprobar que la fuente no esté ya cargada en el almacén
//   3. Enviar archivo original al Wrapper correspondiente (POST /api/procesar)
//   4. Transformar registros JSON crudos al modelo común + construir informe
//   5. Incorporar errores_lectura del Wrapper en informe.rechazados
//   6. Validar cada entidad contra el esquema global (defensa en profundidad)
//   7. Persistir entidades válidas en PostgreSQL/Supabase (transacción por fuente)
//   8. Opcionalmente generar TXT de entrega (Datos_*.txt e Informe_*.txt)
import { COMUNIDADES } from '../config/config.mjs';
import { TRANSFORMADORES } from '../transformations/index.mjs';
import { procesarEnWrapper, ErrorWrapper } from './wrapper.client.mjs';
import { problemasDeEntidad } from './validacion.service.mjs';
import { ErrorPeticion } from './multipart.service.mjs';
import { ErrorAlmacen } from '../repositories/almacen-memoria.mjs';
import {
  contarPorCategoria,
  guardarEntregaTxt,
  integrarErroresLectura,
} from './informe.service.mjs';

function inferirCamposDesdeProblemas(problemas) {
  return [...new Set(problemas.map(motivo =>
    motivo.startsWith('codigo_postal') ? 'codigo_postal'
      : motivo.startsWith('longitud') ? 'longitud'
        : motivo.startsWith('latitud') ? 'latitud'
          : motivo.startsWith('en_localidad') ? 'en_localidad'
            : motivo.startsWith('en_provincia') ? 'en_provincia'
              : motivo.startsWith('ambito') ? 'ambito'
                : motivo.startsWith('direccion') ? 'direccion'
                  : motivo.startsWith('nombre') ? 'nombre'
                    : motivo.startsWith('cod_entidad') ? 'cod_entidad' : null,
  ).filter(Boolean))];
}

export function describirFuentes(config) {
  return Object.values(COMUNIDADES).map(c => ({
    comunidad: c.comunidad,
    id: c.id,
    nombre: c.nombre,
    formatosAdmitidos: c.formatosAdmitidos,
    wrapperUrl: config.wrappers[c.comunidad],
  }));
}

export async function ejecutarCarga({
  almacen,
  config,
  comunidad,
  tipoArchivo,
  archivo,
  fetchFn = fetch,
  opcionesTransformacion = {},
}) {
  const def = COMUNIDADES[comunidad];
  if (!def) {
    throw new ErrorPeticion(
      `Comunidad desconocida: "${comunidad}". Valores admitidos: ${Object.keys(COMUNIDADES).join(', ')}.`,
      'COMUNIDAD_NO_VALIDA',
      400,
    );
  }
  if (!def.formatosAdmitidos.includes(tipoArchivo)) {
    throw new ErrorPeticion(
      `Formato "${tipoArchivo}" no admitido para ${def.nombre}. Admitidos: ${def.formatosAdmitidos.join(', ')}.`,
      'TIPO_ARCHIVO_NO_VALIDO',
      400,
    );
  }

  // Comprobación previa de doble carga (la BD también lo garantiza con carga_fuente).
  const estadoActual = await almacen.estado();
  const yaCargadas = new Set((estadoActual.fuentes ?? []).map(f => f.fuente));
  if (yaCargadas.has(def.id)) {
    throw new ErrorAlmacen(
      'FUENTE_YA_CARGADA',
      `${def.nombre} ya está cargada. Borre el almacén de datos para volver a cargarla.`,
    );
  }

  // 1) Enviar archivo original al Wrapper correspondiente.
  const respuestaWrapper = await procesarEnWrapper({
    wrapperUrl: config.wrappers[def.comunidad],
    tipoArchivo,
    archivo,
    timeoutMs: config.wrapperTimeoutMs,
    fetchFn,
  });

  // 2) Transformar los registros crudos al modelo común.
  const transformar = TRANSFORMADORES[def.comunidad];
  const { entidades, informe } = await transformar(respuestaWrapper.registros, opcionesTransformacion);

  // 3) Incorporar errores técnicos de lectura reportados por el Wrapper.
  integrarErroresLectura(informe, respuestaWrapper.erroresLectura);

  // 4) Validación final antes de persistir (defensa en profundidad).
  const validas = [];
  for (const e of entidades) {
    const problemas = problemasDeEntidad(e, def.id);
    if (problemas.length) {
      const campos = inferirCamposDesdeProblemas(problemas);
      informe.rechazados.push({
        fila: null,
        id: e?.cod_entidad ?? null,
        campo: campos.join(', ') || null,
        categoria: 'faltante',
        motivo: `Registro rechazado: ${problemas.join(' ')}`,
      });
    } else {
      validas.push(e);
    }
  }
  informe.resumen.rechazados = informe.rechazados.length;
  informe.resumen.cargados = validas.length;
  contarPorCategoria(informe);

  if (validas.length === 0) {
    return {
      estadoHttp: 422,
      cuerpo: {
        success: false,
        error: {
          codigo: 'SIN_ENTIDADES_VALIDAS',
          mensaje: 'No hay ninguna entidad válida que cargar. No se ha modificado el almacén.',
        },
        fuente: def.id,
        comunidad: def.comunidad,
        informe,
      },
    };
  }

  // 5) Persistir en una sola transacción por archivo/fuente.
  const subida = await almacen.cargar(def.id, validas);

  let archivos = null;
  if (config.guardarEntregaTxt) {
    archivos = await guardarEntregaTxt({
      fuenteId: def.id,
      entidades: validas,
      informe,
      dirSalida: config.dirSalida,
    });
  }

  return {
    estadoHttp: 200,
    cuerpo: {
      success: true,
      mensaje: `Proceso de carga finalizado: ${validas.length} entidades cargadas.`,
      fuente: def.id,
      comunidad: def.comunidad,
      subida,
      archivos,
      informe,
    },
  };
}

export { ErrorWrapper };
