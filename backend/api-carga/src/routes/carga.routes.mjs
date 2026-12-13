// Definición de rutas HTTP de la API Carga.
export async function despacharRuta(req, res, ruta, controlador, enviar) {
  const metodo = req.method;

  if (ruta === '/health' && metodo === 'GET') {
    return controlador.health(req, res, enviar);
  }
  if (ruta === '/api/fuentes' && metodo === 'GET') {
    return controlador.fuentes(req, res, enviar);
  }
  if (ruta === '/api/almacen/estado' && metodo === 'GET') {
    return controlador.estadoAlmacen(req, res, enviar);
  }
  if (ruta === '/api/carga' && metodo === 'POST') {
    return controlador.cargar(req, res, enviar);
  }
  if (ruta === '/api/almacen' && metodo === 'DELETE') {
    return controlador.borrarAlmacen(req, res, enviar);
  }

  return enviar(404, {
    success: false,
    error: { codigo: 'NO_ENCONTRADO', mensaje: `Endpoint desconocido: ${metodo} ${ruta}` },
  });
}
