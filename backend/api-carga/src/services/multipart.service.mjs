// Parseo de peticiones multipart/form-data sin dependencias externas (usa Web API estándar de Node 18+).

export class ErrorPeticion extends Error {
  constructor(mensaje, codigo = 'PETICION_NO_VALIDA', estadoHttp = 400) {
    super(mensaje);
    this.codigo = codigo;
    this.estadoHttp = estadoHttp;
  }
}

async function leerBufferConLimite(req, maxBytes) {
  const trozos = [];
  let total = 0;
  for await (const trozo of req) {
    total += trozo.length;
    if (total > maxBytes) {
      throw new ErrorPeticion(
        `El archivo supera el tamaño máximo permitido de ${Math.round(maxBytes / 1048576)} MB.`,
        'ARCHIVO_DEMASIADO_GRANDE',
        413,
      );
    }
    trozos.push(trozo);
  }
  return Buffer.concat(trozos);
}

/**
 * Extrae `comunidad`, `tipo_archivo` y `archivo` de una petición multipart/form-data.
 * @returns {Promise<{ comunidad: string, tipoArchivo: string, archivo: File }>}
 */
export async function leerCargaMultipart(req, maxBytes) {
  const contentType = String(req.headers['content-type'] ?? '');
  if (!/^multipart\/form-data/i.test(contentType)) {
    throw new ErrorPeticion('Content-Type debe ser multipart/form-data.');
  }

  const cuerpo = await leerBufferConLimite(req, maxBytes);
  let form;
  try {
    const request = new Request('http://localhost/api/carga', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: cuerpo,
    });
    form = await request.formData();
  } catch {
    throw new ErrorPeticion('No se pudo leer el cuerpo multipart/form-data.');
  }

  const comunidadRaw = form.get('comunidad');
  const tipoArchivoRaw = form.get('tipo_archivo');
  const archivo = form.get('archivo');

  const comunidad = typeof comunidadRaw === 'string' ? comunidadRaw.trim().toLowerCase() : '';
  const tipoArchivo = typeof tipoArchivoRaw === 'string' ? tipoArchivoRaw.trim().toLowerCase().replace(/^\./, '') : '';

  if (!comunidad) {
    throw new ErrorPeticion('El parámetro "comunidad" es obligatorio.');
  }
  if (!tipoArchivo) {
    throw new ErrorPeticion('El parámetro "tipo_archivo" es obligatorio.');
  }
  if (!archivo || typeof archivo === 'string' || typeof archivo.arrayBuffer !== 'function') {
    throw new ErrorPeticion('El parámetro "archivo" debe ser un fichero adjunto.');
  }
  if (archivo.size === 0) {
    throw new ErrorPeticion('El archivo enviado está vacío.');
  }

  return { comunidad, tipoArchivo, archivo };
}
