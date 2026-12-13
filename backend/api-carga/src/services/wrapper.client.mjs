// Cliente HTTP para comunicarse con los tres Wrappers independientes mediante el contrato POST /api/procesar.

export class ErrorWrapper extends Error {
  constructor(codigo, mensaje, estadoHttp = 502, detalle = null) {
    super(mensaje);
    this.codigo = codigo;
    this.estadoHttp = estadoHttp;
    this.detalle = detalle;
  }
}

/**
 * Envía el archivo original al Wrapper correspondiente (multipart/form-data: tipo_archivo + archivo).
 *
 * Contrato esperado del Wrapper:
 *  - 200 OK:  { success: true, total_registros: number, registros: object[], errores_lectura: { fila, mensaje }[] }
 *  - 422:     { success: false, error: { codigo, mensaje } }
 */
export async function procesarEnWrapper({
  wrapperUrl,
  tipoArchivo,
  archivo,
  timeoutMs = 60000,
  fetchFn = fetch,
}) {
  const endpoint = `${wrapperUrl.replace(/\/+$/, '')}/api/procesar`;
  const form = new FormData();
  form.append('tipo_archivo', tipoArchivo);
  form.append('archivo', archivo, archivo.name || `archivo.${tipoArchivo}`);

  const controlador = new AbortController();
  const timer = setTimeout(() => controlador.abort(), timeoutMs);

  let respuesta;
  try {
    respuesta = await fetchFn(endpoint, {
      method: 'POST',
      body: form,
      signal: controlador.signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') {
      throw new ErrorWrapper(
        'WRAPPER_TIMEOUT',
        `El Wrapper (${endpoint}) no respondió antes de ${timeoutMs} ms.`,
        504,
      );
    }
    throw new ErrorWrapper(
      'WRAPPER_NO_DISPONIBLE',
      `No se pudo conectar con el Wrapper (${endpoint}): ${e.message}`,
      502,
    );
  } finally {
    clearTimeout(timer);
  }

  let cuerpo = null;
  const texto = await respuesta.text();
  try {
    cuerpo = texto ? JSON.parse(texto) : null;
  } catch {
    throw new ErrorWrapper(
      'WRAPPER_RESPUESTA_INVALIDA',
      `El Wrapper devolvió una respuesta no JSON (HTTP ${respuesta.status}).`,
      502,
    );
  }

  if (!respuesta.ok || cuerpo?.success === false) {
    const err = cuerpo?.error ?? {};
    const codigo = err.codigo || (respuesta.status === 422 ? 'ESTRUCTURA_NO_VALIDA' : 'ERROR_WRAPPER');
    const mensaje = err.mensaje || `El Wrapper respondió con HTTP ${respuesta.status}.`;
    const estadoHttp = respuesta.status === 422 ? 422 : 502;
    throw new ErrorWrapper(codigo, mensaje, estadoHttp, cuerpo);
  }

  if (!Array.isArray(cuerpo?.registros)) {
    throw new ErrorWrapper(
      'WRAPPER_RESPUESTA_INVALIDA',
      'La respuesta del Wrapper no contiene un array "registros".',
      502,
      cuerpo,
    );
  }

  const erroresLectura = Array.isArray(cuerpo.errores_lectura) ? cuerpo.errores_lectura : [];
  return {
    success: true,
    totalRegistros: typeof cuerpo.total_registros === 'number' ? cuerpo.total_registros : cuerpo.registros.length,
    registros: cuerpo.registros,
    erroresLectura,
  };
}
