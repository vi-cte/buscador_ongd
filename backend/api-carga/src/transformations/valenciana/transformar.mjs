// Transformación de Comunitat Valenciana (CV): recibe registros JSON crudos del Wrapper Valenciana
// y los adapta al modelo global + informe de carga.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { procesarEmails, procesarTelefonos, SEPARADOR } from '../shared/contacto.mjs';
import { cargarFilasCsv, limpiarTexto } from '../shared/csv-util.mjs';
import { contarPorCategoria, posiblesDuplicados } from '../../services/informe.service.mjs';

const DIR_ACTUAL = path.dirname(fileURLToPath(import.meta.url));
const RUTA_MUNICIPIOS = path.join(DIR_ACTUAL, 'municipios_cv.csv');

export const PROVINCIAS_CV = Object.freeze({
  '03': 'Alacant/Alicante',
  '12': 'Castelló/Castellón',
  '46': 'València/Valencia',
});

const AMBITO_POR_SECTOR = Object.freeze({
  'personas mayores': 'MAYORES',
  'personas con discapacidad': 'DISCAPACIDAD',
  'personas con enfermedad mental': 'SALUD_MENTAL',
  'poblacion en general y colectivos socialmente desfavorecidos': 'INCLUSION_SOCIAL',
  'personas migrantes': 'MIGRACION',
  infancia: 'INFANCIA_Y_JUVENTUD',
  mujeres: 'MUJER',
});

const claveSector = t => String(t ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');

let cacheMunicipios = null;
function obtenerMunicipios() {
  if (cacheMunicipios) return cacheMunicipios;
  const mapa = new Map();
  for (const row of cargarFilasCsv(RUTA_MUNICIPIOS)) {
    const cod = String(row.cod_ine ?? row.codigo_ine ?? '').padStart(5, '0');
    const nombre = row.nombre_oficial ?? row.nombre ?? row.municipio ?? '';
    if (/^\d{5}$/.test(cod) && nombre) mapa.set(cod, nombre);
  }
  cacheMunicipios = mapa;
  return mapa;
}

/** Conversión UTM ETRS89 huso 30N (EPSG:25830) -> WGS84 [lon, lat]. */
export function utm30ToLonLat(este, norte) {
  const a = 6378137.0;
  const f = 1 / 298.257222101;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const x = este - 500000.0;
  const y = norte;
  const M = y / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 = mu
    + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu)
    + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu)
    + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu)
    + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sinP = Math.sin(phi1);
  const cosP = Math.cos(phi1);
  const tanP = Math.tan(phi1);
  const N1 = a / Math.sqrt(1 - e2 * sinP ** 2);
  const T1 = tanP ** 2;
  const C1 = ep2 * cosP ** 2;
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinP ** 2, 1.5);
  const D = x / (N1 * k0);
  const lat = phi1 - ((N1 * tanP) / R1) * (
    (D ** 2) / 2
    - ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4) / 24
    + ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * ep2 - 3 * C1 ** 2) * D ** 6) / 720
  );
  const lon0 = (-3 * Math.PI) / 180;
  const lon = lon0 + (
    D
    - ((1 + 2 * T1 + C1) * D ** 3) / 6
    + ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5) / 120
  ) / cosP;
  return [Number(((lon * 180) / Math.PI).toFixed(6)), Number(((lat * 180) / Math.PI).toFixed(6))];
}

export async function transformarValenciana(registros, opciones = {}) {
  const lista = Array.isArray(registros) ? registros : [];
  const municipios = obtenerMunicipios();

  const informe = {
    fuente: 'Comunitat Valenciana',
    resumen: {
      leidos: lista.length,
      cargados: 0,
      rechazados: 0,
      duplicados: 0,
      con_reparaciones: 0,
      con_avisos: 0,
      codigos_postales_obtenidos: 0,
      codigos_postales_no_obtenidos: 0,
      coordenadas_obtenidas: 0,
      coordenadas_no_obtenidas: 0,
    },
    rechazados: [],
    duplicados: [],
    reparados: [],
    avisos: [],
    geolocalizacion: [],
    marcadores_sin_dato: {
      email_zero_gva: 0,
      telefono_0: 0,
    },
    sin_dato_en_origen: {
      codigo_postal: 0,
    },
  };

  const entidades = [];
  const vistos = new Map();

  lista.forEach((row, idx) => {
    const fila = idx + 2; // cabecera en fila 1
    const id = limpiarTexto(row?.id);
    const reparados = [];
    const avisos = [];

    if (!id) {
      informe.rechazados.push({ fila, id: null, campo: 'id', categoria: 'faltante', motivo: 'Falta el identificador.' });
      return;
    }
    if (vistos.has(id)) {
      informe.resumen.duplicados++;
      informe.duplicados.push({
        fila, fila_original: vistos.get(id), id,
        nombre: limpiarTexto(row?.nombre) ?? '',
        tipo: 'exacto', categoria: 'duplicado',
        accion: 'Se conserva la primera aparición y se descarta la repetida.',
      });
      return;
    }
    vistos.set(id, fila);

    const nombre = limpiarTexto(row?.nombre);
    if (!nombre) {
      informe.rechazados.push({ fila, id, campo: 'nombre', categoria: 'faltante', motivo: 'Falta el nombre.' });
      return;
    }

    const codMunRaw = limpiarTexto(row?.cod_ine_mun);
    const codMun = codMunRaw ? codMunRaw.replace(/\D/g, '').padStart(5, '0') : null;
    const codProv = codMun && /^\d{5}$/.test(codMun) ? codMun.slice(0, 2) : null;
    const nomProv = codProv ? PROVINCIAS_CV[codProv] ?? limpiarTexto(row?.provincia) : limpiarTexto(row?.provincia);
    const nomMun = (codMun && municipios.get(codMun)) || limpiarTexto(row?.municipio);

    const ambito = AMBITO_POR_SECTOR[claveSector(row?.sector)] ?? null;
    if (!ambito && limpiarTexto(row?.sector)) {
      avisos.push({ fila, id, campo: 'sector', categoria: 'semantico', mensaje: `Sector "${row.sector}" sin equivalencia en el enum Ambito.` });
    }

    let longitud = null;
    let latitud = null;
    const x = Number(String(row?.x_25830 ?? '').replace(',', '.'));
    const y = Number(String(row?.y_25830 ?? '').replace(',', '.'));
    if (Number.isFinite(x) && Number.isFinite(y) && x >= 600000 && x <= 850000 && y >= 4150000 && y <= 4560000) {
      [longitud, latitud] = utm30ToLonLat(x, y);
    }

    const contactos = [];
    const resEmail = procesarEmails(row?.email);
    if (resEmail.estado === 'marcador') informe.marcadores_sin_dato.email_zero_gva++;
    else if (resEmail.valor) contactos.push(resEmail.valor);
    if (resEmail.estado === 'reparado') reparados.push({ fila, id, campo: 'email', categoria: 'formato', antes: resEmail.original, despues: resEmail.valor, motivo: 'Correo normalizado.' });
    else if (resEmail.estado === 'conservado') avisos.push({ fila, id, campo: 'email', categoria: 'formato', mensaje: `Correo no válido conservado: "${resEmail.original}".` });

    const resTel = procesarTelefonos(row?.telefono);
    if (resTel.estado === 'marcador') informe.marcadores_sin_dato.telefono_0++;
    else if (resTel.valor) contactos.push(resTel.valor);
    if (resTel.estado === 'reparado') reparados.push({ fila, id, campo: 'telefono', categoria: 'formato', antes: resTel.original, despues: resTel.valor, motivo: 'Teléfono normalizado.' });
    else if (resTel.estado === 'conservado') avisos.push({ fila, id, campo: 'telefono', categoria: 'formato', mensaje: `Teléfono no válido conservado: "${resTel.original}".` });

    const cpBruto = limpiarTexto(row?.codigo_postal);
    const cp = cpBruto && /^\d{5}$/.test(cpBruto) ? cpBruto : null;
    if (!cp) informe.sin_dato_en_origen.codigo_postal++;

    if (reparados.length) informe.resumen.con_reparaciones++;
    if (avisos.length) informe.resumen.con_avisos++;
    informe.reparados.push(...reparados);
    informe.avisos.push(...avisos);

    entidades.push({
      cod_entidad: `CV:${id}`,
      nombre,
      ambito,
      direccion: limpiarTexto(row?.domici),
      codigo_postal: cp,
      longitud,
      latitud,
      descripcion: limpiarTexto(row?.tipo_centro),
      contacto: contactos.length ? [...new Set(contactos)].join(SEPARADOR) : null,
      url: null,
      en_localidad: {
        codigo: codMun,
        nombre: nomMun,
        en_provincia: {
          codigo: codProv,
          nombre: nomProv,
        },
      },
    });
  });

  if (opciones.geocodificador) {
    for (const entidad of entidades) {
      if (entidad.latitud !== null && entidad.longitud !== null && entidad.codigo_postal !== null) continue;
      try {
        const geo = await opciones.geocodificador.geocodificar(entidad);
        if (geo) {
          if (entidad.latitud === null && Number.isFinite(geo.latitud)) entidad.latitud = geo.latitud;
          if (entidad.longitud === null && Number.isFinite(geo.longitud)) entidad.longitud = geo.longitud;
          if (entidad.codigo_postal === null && geo.codigo_postal) entidad.codigo_postal = geo.codigo_postal;
          informe.geolocalizacion.push({ id: entidad.cod_entidad.slice(3), estado: 'ok', codigo_postal: entidad.codigo_postal });
        }
      } catch (e) {
        informe.geolocalizacion.push({ id: entidad.cod_entidad.slice(3), estado: 'error', motivo: e.message });
      }
    }
  }

  informe.resumen.codigos_postales_obtenidos = entidades.filter(e => e.codigo_postal !== null).length;
  informe.resumen.codigos_postales_no_obtenidos = entidades.length - informe.resumen.codigos_postales_obtenidos;
  informe.resumen.coordenadas_obtenidas = entidades.filter(e => e.latitud !== null && e.longitud !== null).length;
  informe.resumen.coordenadas_no_obtenidas = entidades.length - informe.resumen.coordenadas_obtenidas;

  posiblesDuplicados(entidades, informe);
  informe.resumen.cargados = entidades.length;
  informe.resumen.rechazados = informe.rechazados.length;
  contarPorCategoria(informe);

  return { entidades, informe };
}
