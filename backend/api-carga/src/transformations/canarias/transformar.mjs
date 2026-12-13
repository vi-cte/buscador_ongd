// Transformación de Canarias (CAN): recibe registros JSON crudos del Wrapper Canarias
// y los adapta al modelo global + informe de carga.
import { procesarTelefonos, procesarUrl, SEPARADOR } from '../shared/contacto.mjs';
import { contarPorCategoria, posiblesDuplicados } from '../../services/informe.service.mjs';

const PROVINCIAS_CANARIAS = Object.freeze({
  '35': 'Las Palmas',
  '38': 'Santa Cruz de Tenerife',
});

const AREA_POR_NOMBRE = Object.freeze({
  Discapacidad: 'DISCAPACIDAD',
  'Exclusión Social': 'INCLUSION_SOCIAL',
  'Tercera Edad': 'MAYORES',
  'Menores Y Juventud': 'INFANCIA_Y_JUVENTUD',
  Mujer: 'MUJER',
  Voluntariado: 'VOLUNTARIADO_Y_PARTICIPACION_COMUNITARIA',
  'Centros Ocupacionales': 'EMPLEO_E_INSERCION_LABORAL',
  Drogodependencia: 'SALUD_Y_ATENCION_SOCIOSANITARIA',
});

const AMBITO_POR_PAREJA = Object.freeze({
  'Varios\u0000A': ['CULTURA_Y_DESARROLLO_COMUNITARIO'],
  'Varios\u0000B': ['EMPLEO_E_INSERCION_LABORAL'],
  'Varios\u0000D': ['MIGRACION'],
  'Varios\u0000E': ['CULTURA_Y_DESARROLLO_COMUNITARIO'],
  'Varios\u0000H': ['SALUD_Y_ATENCION_SOCIOSANITARIA'],
  'Voluntariado\u00003': ['VOLUNTARIADO_Y_PARTICIPACION_COMUNITARIA', 'SALUD_Y_ATENCION_SOCIOSANITARIA'],
  'Voluntariado\u00004': ['VOLUNTARIADO_Y_PARTICIPACION_COMUNITARIA', 'EDUCACION_Y_FORMACION', 'CULTURA_Y_DESARROLLO_COMUNITARIO'],
});

const marcador = v => typeof v === 'string' && /^_u$/i.test(v.trim());
const texto = v => {
  if (v === null || v === undefined) return null;
  const limpio = String(v).replace(/\s+/g, ' ').trim();
  return !limpio || /^_u$/i.test(limpio) ? null : limpio;
};
const clave = t => String(t ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');

function mapStreetAddress(fila) {
  const tipo = texto(fila.direccion_tipo_via);
  const via = texto(fila.direccion_nombre_via);
  const numero = texto(fila.direccion_numero);
  const complemento = texto(fila.direccion_complemento);
  const tNorm = clave(tipo);
  const vNorm = clave(via);
  const calle = tipo && via && vNorm !== tNorm && !vNorm.startsWith(`${tNorm} `) ? `${tipo} ${via}` : (via ?? tipo);
  const partes = calle ? [calle] : [];
  const nNorm = clave(numero);
  const cNorm = clave(calle);
  if (numero && cNorm !== nNorm && !cNorm.endsWith(` ${nNorm}`)) partes.push(numero);
  if (complemento && !partes.some(p => clave(p) === clave(complemento))) partes.push(complemento);
  return partes.length ? partes.join(', ') : null;
}

function ambitoDe(fila) {
  const pareja = `${texto(fila.area_nombre) ?? ''}\u0000${texto(fila.subarea_id) ?? ''}`;
  if (AMBITO_POR_PAREJA[pareja]) return AMBITO_POR_PAREJA[pareja][0];
  return AREA_POR_NOMBRE[texto(fila.area_nombre)] ?? null;
}

export async function transformarCanarias(registros, opciones = {}) {
  const filas = Array.isArray(registros) ? registros : [];

  const informe = {
    fuente: 'Canarias',
    resumen: {
      leidos: filas.length,
      cargados: 0,
      rechazados: 0,
      duplicados: 0,
      con_reparaciones: 0,
      con_avisos: 0,
      geolocalizadas: 0,
      sin_geolocalizacion: 0,
    },
    rechazados: [],
    duplicados: [],
    reparados: [],
    avisos: [],
    geolocalizacion: [],
    posibles_duplicados: [],
    marcadores_sin_dato: {},
    campos_vacios: {},
    sin_dato_en_origen: {},
  };

  const marcadores = [
    'direccion_complemento', 'direccion_provincia_id', 'direccion_provincia_nombre',
    'direccion_municipio_nombre', 'direccion_isla_id', 'direccion_isla_nombre',
    'telefono_1', 'telefono_2', 'pagina_web', 'area_id', 'area_nombre', 'subarea_id', 'subarea_nombre',
  ];
  for (const campo of marcadores) {
    informe.marcadores_sin_dato[campo] = filas.filter(f => marcador(f?.[campo])).length;
  }
  informe.campos_vacios.direccion_tipo_via = filas.filter(f => !texto(f?.direccion_tipo_via) && !marcador(f?.direccion_tipo_via)).length;
  informe.sin_dato_en_origen.isla_no_aplica = filas.filter(f => {
    const prov = texto(f?.direccion_provincia_id);
    return prov && !PROVINCIAS_CANARIAS[prov] && marcador(f?.direccion_isla_id);
  }).length;

  const entidades = [];
  const vistos = new Map();
  const conReparaciones = new Set();
  const conAvisos = new Set();

  for (let i = 0; i < filas.length; i++) {
    const fila = filas[i] ?? {};
    const numFila = i + 1;
    const id = texto(fila.numero_registro);

    if (!id) {
      informe.rechazados.push({ fila: numFila, id: null, campo: 'numero_registro', categoria: 'faltante', motivo: 'Falta numero_registro.' });
      continue;
    }

    if (vistos.has(id)) {
      informe.duplicados.push({
        fila: numFila, fila_original: vistos.get(id), id,
        nombre: texto(fila.nombre_entidad ?? fila.nombre) ?? '',
        tipo: 'exacto', categoria: 'duplicado',
        accion: 'Se conserva la primera aparición y se descarta la repetida.',
      });
      continue;
    }
    vistos.set(id, numFila);

    const nombre = texto(fila.nombre_entidad ?? fila.nombre);
    if (!nombre) {
      informe.rechazados.push({ fila: numFila, id, campo: 'nombre_entidad', categoria: 'faltante', motivo: 'Falta el nombre de la entidad.' });
      continue;
    }

    const contactos = [];
    for (const campo of ['telefono_1', 'telefono_2']) {
      const bruto = texto(fila[campo]);
      if (!bruto) continue;
      const res = procesarTelefonos(bruto.replace(/^\(34\)\s*/, '+34'));
      if (res.valor) contactos.push(res.valor);
      if (res.estado === 'reparado') {
        conReparaciones.add(id);
        informe.reparados.push({ fila: numFila, id, campo, categoria: 'formato', antes: bruto, despues: res.valor, motivo: 'Teléfono normalizado.' });
      } else if (res.estado === 'conservado') {
        conAvisos.add(id);
        informe.avisos.push({ fila: numFila, id, campo, categoria: 'formato', mensaje: `No se pudo validar el teléfono "${bruto}".` });
      }
    }

    let url = null;
    const urlBruta = texto(fila.pagina_web);
    if (urlBruta) {
      const resUrl = procesarUrl(urlBruta);
      url = resUrl.valor;
      if (resUrl.estado === 'reparado') {
        conReparaciones.add(id);
        informe.reparados.push({ fila: numFila, id, campo: 'pagina_web', categoria: 'formato', antes: urlBruta, despues: url, motivo: 'URL normalizada.' });
      } else if (resUrl.estado === 'conservado') {
        conAvisos.add(id);
        informe.avisos.push({ fila: numFila, id, campo: 'pagina_web', categoria: 'formato', mensaje: `No se pudo validar la URL "${urlBruta}".` });
      }
    }

    const provCod = texto(fila.direccion_provincia_id)?.padStart(2, '0') ?? null;
    const munCod = texto(fila.direccion_municipio_id)?.padStart(5, '0') ?? null;

    const entidad = {
      cod_entidad: `CAN:${id}`,
      nombre,
      ambito: ambitoDe(fila),
      direccion: mapStreetAddress(fila),
      codigo_postal: texto(fila.direccion_codigo_postal),
      longitud: Number.isFinite(Number(fila.longitud)) && fila.longitud !== null && fila.longitud !== '' ? Number(fila.longitud) : null,
      latitud: Number.isFinite(Number(fila.latitud)) && fila.latitud !== null && fila.latitud !== '' ? Number(fila.latitud) : null,
      descripcion: texto(fila.subarea_nombre ?? fila.area_nombre),
      contacto: contactos.length ? [...new Set(contactos)].join(SEPARADOR) : null,
      url,
      en_localidad: {
        codigo: munCod,
        nombre: texto(fila.direccion_municipio_nombre),
        en_provincia: {
          codigo: provCod,
          nombre: texto(fila.direccion_provincia_nombre) ?? PROVINCIAS_CANARIAS[provCod] ?? null,
        },
      },
    };

    if (opciones.geocodificador && (entidad.latitud === null || entidad.longitud === null)) {
      try {
        const geo = await opciones.geocodificador.geocodificar(entidad);
        if (geo && Number.isFinite(geo.latitud) && Number.isFinite(geo.longitud)) {
          entidad.latitud = geo.latitud;
          entidad.longitud = geo.longitud;
          if (!entidad.codigo_postal && geo.codigo_postal) entidad.codigo_postal = geo.codigo_postal;
          informe.geolocalizacion.push({ id, estado: 'ok', codigo_postal: entidad.codigo_postal });
        }
      } catch (e) {
        informe.geolocalizacion.push({ id, estado: 'error', motivo: e.message });
      }
    }

    entidades.push(entidad);
  }

  posiblesDuplicados(entidades, informe);
  informe.resumen.cargados = entidades.length;
  informe.resumen.rechazados = informe.rechazados.length;
  informe.resumen.duplicados = informe.duplicados.length;
  informe.resumen.con_reparaciones = conReparaciones.size;
  informe.resumen.con_avisos = conAvisos.size;
  informe.resumen.geolocalizadas = entidades.filter(e => e.latitud !== null && e.longitud !== null).length;
  informe.resumen.sin_geolocalizacion = entidades.length - informe.resumen.geolocalizadas;
  contarPorCategoria(informe);

  return { entidades, informe };
}
