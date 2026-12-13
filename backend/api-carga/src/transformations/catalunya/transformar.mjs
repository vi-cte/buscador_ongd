// Transformación de Catalunya (CAT): recibe registros JSON crudos del Wrapper Catalunya
// y los adapta al modelo global + informe de carga.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { procesarEmails, procesarTelefonos, procesarUrl, SEPARADOR } from '../shared/contacto.mjs';
import { separarNombre, normalizarDireccion } from '../shared/nombres.mjs';
import { cargarFilasCsv, normalizarClave, limpiarTexto } from '../shared/csv-util.mjs';
import { contarPorCategoria, posiblesDuplicados } from '../../services/informe.service.mjs';

const DIR_ACTUAL = path.dirname(fileURLToPath(import.meta.url));
const RUTA_MUNICIPIOS = path.join(DIR_ACTUAL, 'municipios_catalunya.csv');

const TABLA_PROVINCIAS_CP = Object.freeze({
  '08': { codigo: '08', nombre: 'Barcelona' },
  '17': { codigo: '17', nombre: 'Girona' },
  '25': { codigo: '25', nombre: 'Lleida' },
  '43': { codigo: '43', nombre: 'Tarragona' },
});

let cacheMunicipios = null;
function obtenerDiccionarioMunicipios() {
  if (cacheMunicipios) return cacheMunicipios;
  const mapa = new Map();
  for (const row of cargarFilasCsv(RUTA_MUNICIPIOS)) {
    const entrada = {
      nombreOficial: row.nombre_oficial,
      codigoIne: row.codigo_ine,
      provinciaCodigo: row.provincia_codigo,
      provinciaNombre: row.provincia_nombre,
    };
    const k1 = normalizarClave(row.municipi_xml);
    const k2 = normalizarClave(row.nombre_oficial);
    if (k1) mapa.set(k1, entrada);
    if (k2) mapa.set(k2, entrada);
  }
  cacheMunicipios = mapa;
  return mapa;
}

export async function transformarCatalunya(registros, opciones = {}) {
  const lista = Array.isArray(registros) ? registros : [];
  const municipios = obtenerDiccionarioMunicipios();

  const informe = {
    fuente: 'Catalunya',
    resumen: {
      leidos: lista.length,
      cargados: 0,
      rechazados: 0,
      duplicados: 0,
      con_reparaciones: 0,
      con_avisos: 0,
      coordenadas_obtenidas: 0,
      coordenadas_no_obtenidas: 0,
    },
    rechazados: [],
    duplicados: [],
    reparados: [],
    avisos: [],
    sin_dato_en_origen: {
      ambito: lista.length,
      latitud_longitud: lista.length,
    },
  };

  const entidades = [];
  const vistos = new Map();

  lista.forEach((item, indice) => {
    const fila = indice + 1;
    const id = limpiarTexto(item?.n_mero_registre ?? item?.numero_registre ?? item?.id);
    const reparados = [];
    const avisos = [];

    const reparar = (campo, antes, despues, motivo, categoria = 'formato') => {
      reparados.push({ fila, id, campo, categoria, antes, despues, motivo });
    };
    const avisar = (campo, mensaje, categoria = 'formato') => {
      avisos.push({ fila, id, campo, categoria, mensaje });
    };

    if (!id) {
      informe.rechazados.push({ fila, id: null, campo: 'n_mero_registre', categoria: 'faltante', motivo: 'Falta el número de registro.' });
      return;
    }

    if (vistos.has(id)) {
      informe.resumen.duplicados++;
      informe.duplicados.push({
        fila, fila_original: vistos.get(id), id,
        nombre: limpiarTexto(item?.nom_entitat) ?? '',
        tipo: 'exacto', categoria: 'duplicado',
        accion: 'Se conserva la primera aparición y se descarta la repetida.',
      });
      return;
    }
    vistos.set(id, fila);

    const nombreBruto = limpiarTexto(item?.nom_entitat);
    if (!nombreBruto) {
      informe.rechazados.push({ fila, id, campo: 'nom_entitat', categoria: 'faltante', motivo: 'Falta el nombre de la entidad.' });
      return;
    }
    const nombreSeparado = separarNombre(nombreBruto);
    if (nombreSeparado !== nombreBruto) {
      reparar('nom_entitat', nombreBruto, nombreSeparado, 'Se restauran espacios en nombre pegado.');
    }

    const dirBruta = limpiarTexto(item?.adre_a ?? item?.adreca);
    const dirNormalizada = dirBruta ? normalizarDireccion(dirBruta) : null;
    if (dirBruta && dirNormalizada !== dirBruta) {
      reparar('adre_a', dirBruta, dirNormalizada, 'Se restauran espacios y separadores en dirección pegada.');
    }

    const cpBruto = limpiarTexto(item?.codi_postal);
    let cp = cpBruto ? cpBruto.replace(/\s+/g, '') : null;
    if (cp && /^\d{4}$/.test(cp)) {
      reparar('codi_postal', cpBruto, `0${cp}`, 'Se añade el cero inicial al código postal.');
      cp = `0${cp}`;
    } else if (cp && !/^\d{5}$/.test(cp)) {
      avisar('codi_postal', `El CP de origen "${cpBruto}" no tiene 5 dígitos.`, 'semantico');
      cp = null;
    }

    const munBruto = limpiarTexto(item?.municipi);
    const munInfo = munBruto ? municipios.get(normalizarClave(munBruto)) : null;
    const prefijoCp = cp ? cp.slice(0, 2) : null;
    const provPorCp = prefijoCp ? TABLA_PROVINCIAS_CP[prefijoCp] : null;

    if (cp && provPorCp && munInfo && munInfo.provinciaCodigo !== provPorCp.codigo) {
      avisar('codi_postal', `El CP "${cp}" no corresponde a la provincia del municipio "${munInfo.nombreOficial}".`, 'semantico');
    }

    const contactoPartes = [];
    for (const [campo, proc] of [['tel_fon', procesarTelefonos], ['adre_a_electr_nica', procesarEmails]]) {
      const bruto = limpiarTexto(item?.[campo]);
      if (!bruto) continue;
      const res = proc(bruto);
      if (res.valor) contactoPartes.push(res.valor);
      if (res.estado === 'reparado') reparar(campo, bruto, res.valor, 'Formato de contacto normalizado.');
      else if (res.estado === 'conservado') avisar(campo, `No se pudo validar "${bruto}"; se conserva el original.`);
    }

    let url = null;
    const urlBruta = limpiarTexto(item?.web);
    if (urlBruta) {
      const resUrl = procesarUrl(urlBruta);
      url = resUrl.valor;
      if (resUrl.estado === 'reparado') reparar('web', urlBruta, url, 'URL normalizada.');
      else if (resUrl.estado === 'conservado') avisar('web', `No se pudo validar la URL "${urlBruta}"; se conserva el original.`);
    }

    const longitud = Number.isFinite(Number(item?.longitud)) && item?.longitud !== '' && item?.longitud !== null ? Number(item.longitud) : null;
    const latitud = Number.isFinite(Number(item?.latitud)) && item?.latitud !== '' && item?.latitud !== null ? Number(item.latitud) : null;
    const ambito = limpiarTexto(item?.ambito) ?? null;

    const entidad = {
      cod_entidad: `CAT:${id}`,
      nombre: nombreSeparado,
      ambito,
      direccion: dirNormalizada,
      codigo_postal: cp,
      longitud,
      latitud,
      descripcion: limpiarTexto(item?.descripci ?? item?.finalitat ?? item?.descripcio),
      contacto: contactoPartes.length ? [...new Set(contactoPartes)].join(SEPARADOR) : null,
      url,
      en_localidad: {
        codigo: munInfo?.codigoIne ?? null,
        nombre: munInfo?.nombreOficial ?? munBruto,
        en_provincia: {
          codigo: munInfo?.provinciaCodigo ?? provPorCp?.codigo ?? null,
          nombre: munInfo?.provinciaNombre ?? provPorCp?.nombre ?? null,
        },
      },
    };

    if (reparados.length) informe.resumen.con_reparaciones++;
    if (avisos.length) informe.resumen.con_avisos++;
    informe.reparados.push(...reparados);
    informe.avisos.push(...avisos);
    entidades.push(entidad);
  });

  if (opciones.geocodificador) {
    let obtenidas = 0;
    let noObtenidas = 0;
    for (const entidad of entidades) {
      if (entidad.latitud !== null && entidad.longitud !== null) { obtenidas++; continue; }
      try {
        const geo = await opciones.geocodificador.geocodificar(entidad);
        if (geo && Number.isFinite(geo.latitud) && Number.isFinite(geo.longitud)) {
          entidad.latitud = geo.latitud;
          entidad.longitud = geo.longitud;
          if (!entidad.codigo_postal && geo.codigo_postal) entidad.codigo_postal = geo.codigo_postal;
          obtenidas++;
          informe.reparados.push({
            fila: null, id: entidad.cod_entidad.slice(4), campo: 'latitud, longitud', categoria: 'faltante',
            antes: null, despues: `${geo.latitud}, ${geo.longitud}`,
            motivo: 'El XML no incluye coordenadas; obtenidas mediante geocodificación en API Carga.',
          });
        } else {
          noObtenidas++;
        }
      } catch (e) {
        noObtenidas++;
        informe.avisos.push({ fila: null, id: entidad.cod_entidad.slice(4), campo: 'latitud, longitud', categoria: 'faltante', mensaje: `Error de geocodificación: ${e.message}` });
      }
    }
    informe.resumen.coordenadas_obtenidas = obtenidas;
    informe.resumen.coordenadas_no_obtenidas = noObtenidas;
  } else {
    informe.resumen.coordenadas_obtenidas = entidades.filter(e => e.latitud !== null && e.longitud !== null).length;
    informe.resumen.coordenadas_no_obtenidas = entidades.length - informe.resumen.coordenadas_obtenidas;
  }

  if (typeof opciones.clasificadorAmbito === 'function') {
    await opciones.clasificadorAmbito(entidades, informe);
  }

  posiblesDuplicados(entidades, informe);
  informe.resumen.cargados = entidades.length;
  informe.resumen.rechazados = informe.rechazados.length;
  contarPorCategoria(informe);

  return { entidades, informe };
}
