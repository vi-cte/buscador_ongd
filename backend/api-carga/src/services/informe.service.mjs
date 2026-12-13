// Gestión y exportación de informes de carga en la API Carga.
// Reutiliza lib/informe.mjs y el formato TSV/TXT de tools/exportar-entrega.mjs.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CATEGORIAS, contarPorCategoria, posiblesDuplicados } from './informe.mjs';

export { CATEGORIAS, contarPorCategoria, posiblesDuplicados };

/**
 * Incorpora errores técnicos de lectura devueltos por un Wrapper en informe.rechazados.
 */
export function integrarErroresLectura(informe, erroresLectura = []) {
  if (!Array.isArray(erroresLectura) || erroresLectura.length === 0) return informe;
  for (const err of erroresLectura) {
    informe.rechazados.push({
      fila: err?.fila ?? null,
      id: err?.id ?? null,
      campo: err?.campo ?? null,
      categoria: 'formato',
      motivo: err?.mensaje ?? 'No se ha podido interpretar la estructura del registro en el Wrapper.',
    });
  }
  informe.resumen.leidos = (informe.resumen.leidos ?? 0) + erroresLectura.length;
  informe.resumen.rechazados = informe.rechazados.length;
  return informe;
}

export function aTsv(entidades) {
  const columnas = [
    'cod_entidad', 'nombre', 'ambito', 'direccion', 'codigo_postal',
    'longitud', 'latitud', 'descripcion', 'contacto', 'url',
    'en_localidad.codigo', 'en_localidad.nombre',
    'en_localidad.en_provincia.codigo', 'en_localidad.en_provincia.nombre',
  ];
  const celda = v => String(v ?? '');
  const filas = entidades.map(e => {
    const l = e.en_localidad;
    const p = l.en_provincia;
    return [
      e.cod_entidad, e.nombre, e.ambito, e.direccion, e.codigo_postal,
      e.longitud, e.latitud, e.descripcion, e.contacto, e.url,
      l.codigo, l.nombre, p.codigo, p.nombre,
    ].map(celda).join('\t');
  });
  return [columnas.join('\t'), ...filas].join('\n');
}

export function textoInforme(informe, incluirIncidenciasCanarias = false) {
  const secciones = [
    'Resumen:',
    JSON.stringify(informe.resumen, null, 2),
    'Registros Reparados:',
    JSON.stringify(informe.reparados ?? [], null, 2),
    'Registros Rechazados:',
    JSON.stringify(informe.rechazados ?? [], null, 2),
  ];

  if (Array.isArray(informe.geolocalizacion) && informe.geolocalizacion.length) {
    secciones.push('Geolocalización:', JSON.stringify(informe.geolocalizacion, null, 2));
  }

  if (incluirIncidenciasCanarias) {
    secciones.push(
      'Registros Duplicados:',
      JSON.stringify(informe.duplicados ?? [], null, 2),
      'Avisos:',
      JSON.stringify(informe.avisos ?? [], null, 2),
      'Marcadores sin dato:',
      JSON.stringify(informe.marcadores_sin_dato ?? {}, null, 2),
      'Campos vacíos:',
      JSON.stringify(informe.campos_vacios ?? {}, null, 2),
      'Sin dato en origen:',
      JSON.stringify(informe.sin_dato_en_origen ?? {}, null, 2),
    );
  }

  return secciones.join('\n\n');
}

export async function guardarEntregaTxt({ fuenteId, entidades, informe, dirSalida }) {
  await mkdir(dirSalida, { recursive: true });
  const archivos = {
    datos: path.join(dirSalida, `Datos_${fuenteId}.txt`),
    informe: path.join(dirSalida, `Informe_${fuenteId}.txt`),
  };
  await Promise.all([
    writeFile(archivos.datos, aTsv(entidades), 'utf8'),
    writeFile(archivos.informe, textoInforme(informe, fuenteId === 'CAN'), 'utf8'),
  ]);
  return archivos;
}
