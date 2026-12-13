// Utilidad compartida para leer diccionarios CSV de municipios en API Carga.
import fs from 'node:fs';

export function parseCsv(texto) {
  const contenido = String(texto).replace(/^\uFEFF/, '');
  const filas = [];
  let fila = [];
  let campo = '';
  let dentroComillas = false;

  for (let i = 0; i < contenido.length; i++) {
    const ch = contenido[i];
    if (ch === '"') {
      if (dentroComillas && contenido[i + 1] === '"') {
        campo += '"';
        i++;
      } else {
        dentroComillas = !dentroComillas;
      }
    } else if (ch === ',' && !dentroComillas) {
      fila.push(campo);
      campo = '';
    } else if ((ch === '\n' || ch === '\r') && !dentroComillas) {
      if (ch === '\r' && contenido[i + 1] === '\n') i++;
      fila.push(campo);
      campo = '';
      if (fila.some(v => v.trim() !== '')) filas.push(fila);
      fila = [];
    } else {
      campo += ch;
    }
  }
  if (campo.length > 0 || fila.length > 0) {
    fila.push(campo);
    if (fila.some(v => v.trim() !== '')) filas.push(fila);
  }
  return filas;
}

export function cargarFilasCsv(ruta) {
  const filas = parseCsv(fs.readFileSync(ruta, 'utf8'));
  if (filas.length < 2) return [];
  const cabeceras = filas[0].map(c => c.trim());
  return filas.slice(1).map(fila => {
    const obj = {};
    cabeceras.forEach((cab, idx) => { obj[cab] = (fila[idx] ?? '').trim(); });
    return obj;
  });
}

export const normalizarClave = texto => String(texto ?? '')
  .trim()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '');

export const limpiarTexto = valor => {
  if (valor === null || valor === undefined) return null;
  const t = String(valor).replace(/\s+/g, ' ').trim();
  return t === '' ? null : t;
};
