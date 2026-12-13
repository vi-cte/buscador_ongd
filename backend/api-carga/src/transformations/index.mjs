// Registro de transformadores por comunidad autónoma.
import { transformarCatalunya } from './catalunya/transformar.mjs';
import { transformarValenciana } from './valenciana/transformar.mjs';
import { transformarCanarias } from './canarias/transformar.mjs';

export const TRANSFORMADORES = Object.freeze({
  catalunya: transformarCatalunya,
  comunitat_valenciana: transformarValenciana,
  canarias: transformarCanarias,
});
