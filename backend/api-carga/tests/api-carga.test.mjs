import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { crearServidorCarga } from '../src/server.mjs';
import { AlmacenMemoria } from '../src/repositories/almacen-memoria.mjs';

function configBase(dirSalida) {
  return {
    puerto: 0,
    host: '127.0.0.1',
    supabaseUrl: '',
    supabaseClave: '',
    wrappers: {
      catalunya: 'http://wrapper-catalunya:3003',
      comunitat_valenciana: 'http://wrapper-valenciana:3004',
      canarias: 'http://wrapper-canarias:3005',
    },
    wrapperTimeoutMs: 5000,
    dirSalida,
    guardarEntregaTxt: false,
    maxBytes: 5 * 1024 * 1024,
    corsOrigin: '*',
  };
}

async function iniciarServidor(fetchFn) {
  const dirSalida = await mkdtemp(path.join(os.tmpdir(), 'api-carga-test-'));
  const almacen = new AlmacenMemoria();
  const servidor = crearServidorCarga(configBase(dirSalida), { almacen, fetchFn });
  await new Promise(resolve => servidor.listen(0, '127.0.0.1', resolve));
  const { port } = servidor.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    almacen,
    cerrar: () => new Promise(resolve => servidor.close(resolve)),
  };
}

function crearForm(comunidad, tipoArchivo, contenido, nombreArchivo) {
  const form = new FormData();
  if (comunidad !== null) form.append('comunidad', comunidad);
  if (tipoArchivo !== null) form.append('tipo_archivo', tipoArchivo);
  if (contenido !== null) form.append('archivo', new Blob([contenido], { type: 'text/plain' }), nombreArchivo);
  return form;
}

test('GET /health y GET /api/fuentes devuelven la configuración esperada', async () => {
  const srv = await iniciarServidor(() => { throw new Error('No debería llamar al wrapper'); });
  try {
    const rHealth = await fetch(`${srv.baseUrl}/health`);
    assert.equal(rHealth.status, 200);
    const health = await rHealth.json();
    assert.equal(health.success, true);
    assert.equal(health.servicio, 'api-carga');
    assert.equal(health.almacen, 'memoria');

    const rFuentes = await fetch(`${srv.baseUrl}/api/fuentes`);
    assert.equal(rFuentes.status, 200);
    const fuentes = await rFuentes.json();
    assert.deepEqual(fuentes.fuentes.map(f => f.comunidad), ['catalunya', 'comunitat_valenciana', 'canarias']);
  } finally {
    await srv.cerrar();
  }
});

test('POST /api/carga valida comunidad, tipo_archivo y archivo obligatorio', async () => {
  const srv = await iniciarServidor(() => { throw new Error('No debería llamar al wrapper'); });
  try {
    const r1 = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('madrid', 'xml', '<root/>', 'test.xml'),
    });
    assert.equal(r1.status, 400);
    assert.equal((await r1.json()).error.codigo, 'COMUNIDAD_NO_VALIDA');

    const r2 = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('catalunya', 'csv', 'a,b', 'test.csv'),
    });
    assert.equal(r2.status, 400);
    assert.equal((await r2.json()).error.codigo, 'TIPO_ARCHIVO_NO_VALIDO');

    const r3 = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('catalunya', 'xml', null, 'test.xml'),
    });
    assert.equal(r3.status, 400);
  } finally {
    await srv.cerrar();
  }
});

test('POST /api/carga procesa CAT con wrapper simulado, integra errores_lectura y bloquea doble carga', async () => {
  let urlLlamada = '';
  const fetchMock = async (url, init) => {
    urlLlamada = url;
    assert.equal(init.method, 'POST');
    assert.ok(init.body instanceof FormData);
    assert.equal(init.body.get('tipo_archivo'), 'xml');
    return new Response(JSON.stringify({
      success: true,
      total_registros: 1,
      registros: [
        {
          n_mero_registre: '101',
          nom_entitat: 'FundacióServeiGironí',
          adre_a: 'CarrerMajor,12',
          codi_postal: '08001',
          municipi: 'Barcelona',
          tel_fon: '931234567',
          longitud: 2.1734,
          latitud: 41.3851,
          ambito: 'INCLUSION_SOCIAL',
        },
      ],
      errores_lectura: [
        { fila: 4, mensaje: 'No se pudo leer el nodo XML.' },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const srv = await iniciarServidor(fetchMock);
  try {
    const r = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('catalunya', 'xml', '<xml>demo</xml>', 'cat.xml'),
    });
    assert.equal(r.status, 200);
    assert.equal(urlLlamada, 'http://wrapper-catalunya:3003/api/procesar');
    const body = await r.json();
    assert.equal(body.success, true);
    assert.equal(body.fuente, 'CAT');
    assert.equal(body.informe.resumen.cargados, 1);
    assert.equal(body.informe.resumen.rechazados, 1);
    assert.equal(body.informe.rechazados[0].fila, 4);
    assert.equal(body.informe.reparados.some(i => i.campo === 'nom_entitat'), true);

    // Doble carga -> 409
    const rDup = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('catalunya', 'xml', '<xml>demo</xml>', 'cat.xml'),
    });
    assert.equal(rDup.status, 409);
    assert.equal((await rDup.json()).error.codigo, 'FUENTE_YA_CARGADA');

    // DELETE sin cabecera -> 400; con cabecera -> 200
    const rDelFail = await fetch(`${srv.baseUrl}/api/almacen`, { method: 'DELETE' });
    assert.equal(rDelFail.status, 400);
    const rDelOk = await fetch(`${srv.baseUrl}/api/almacen`, {
      method: 'DELETE',
      headers: { 'X-Confirmar': 'borrar' },
    });
    assert.equal(rDelOk.status, 200);
    const delBody = await rDelOk.json();
    assert.equal(delBody.estado.totales.entidades, 0);
  } finally {
    await srv.cerrar();
  }
});

test('POST /api/carga propaga HTTP 422 del Wrapper cuando el archivo tiene estructura no válida', async () => {
  const fetchMock = async () => new Response(JSON.stringify({
    success: false,
    error: { codigo: 'ESTRUCTURA_NO_VALIDA', mensaje: 'Cabeceras CSV incorrectas.' },
  }), { status: 422, headers: { 'Content-Type': 'application/json' } });

  const srv = await iniciarServidor(fetchMock);
  try {
    const r = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('comunitat_valenciana', 'csv', 'mal,csv', 'cv.csv'),
    });
    assert.equal(r.status, 422);
    const body = await r.json();
    assert.equal(body.success, false);
    assert.equal(body.error.codigo, 'ESTRUCTURA_NO_VALIDA');
  } finally {
    await srv.cerrar();
  }
});

test('POST /api/carga transforma Canarias y conserva estructura de informe CAN', async () => {
  const fetchMock = async () => new Response(JSON.stringify({
    success: true,
    total_registros: 1,
    registros: [
      {
        numero_registro: '555',
        nombre_entidad: 'Asociación Canaria',
        area_nombre: 'Discapacidad',
        direccion_tipo_via: 'Calle',
        direccion_nombre_via: 'Mayor',
        direccion_numero: '10',
        direccion_codigo_postal: '35001',
        direccion_municipio_id: '35016',
        direccion_municipio_nombre: 'Las Palmas de Gran Canaria',
        direccion_provincia_id: '35',
        direccion_provincia_nombre: 'Las Palmas',
        telefono_1: '(34) 928123456',
        longitud: -15.4363,
        latitud: 28.1235,
      },
    ],
    errores_lectura: [],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const srv = await iniciarServidor(fetchMock);
  try {
    const r = await fetch(`${srv.baseUrl}/api/carga`, {
      method: 'POST',
      body: crearForm('canarias', 'json', '[]', 'can.json'),
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.fuente, 'CAN');
    assert.equal(body.informe.resumen.cargados, 1);
    assert.equal(body.informe.resumen.geolocalizadas, 1);
    assert.equal(body.informe.resumen.sin_geolocalizacion, 0);
  } finally {
    await srv.cerrar();
  }
});
