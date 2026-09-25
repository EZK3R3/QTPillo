import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { ContextoHecho } from './modelo';

/**
 * Contexto del hecho (T14) en palabras: vía, barrio y comuna, hora local, día hábil o festivo, sol y clima, y de
 * dónde salió cada dato (real o simulado). Lo que falta se dice «no disponible»; nunca se rellena.
 */

export const NO_DISPONIBLE = 'No disponible';

/** Códigos de tiempo WMO (Open-Meteo) agrupados en palabras. */
export function describirClima(codigo: number | null): string | null {
  if (codigo === null) return null;
  if (codigo === 0) return 'Despejado';
  if (codigo <= 3) return 'Parcialmente nublado';
  if (codigo === 45 || codigo === 48) return 'Niebla';
  if (codigo >= 51 && codigo <= 57) return 'Llovizna';
  if (codigo >= 61 && codigo <= 67) return 'Lluvia';
  if (codigo >= 71 && codigo <= 77) return 'Nieve';
  if (codigo >= 80 && codigo <= 82) return 'Chubascos';
  if (codigo >= 95) return 'Tormenta';
  return `Código WMO ${codigo}`;
}

const VIA: Readonly<Record<string, string>> = {
  motorway: 'autopista',
  trunk: 'vía troncal',
  primary: 'vía arterial principal',
  secondary: 'vía arterial secundaria',
  tertiary: 'vía colectora',
  residential: 'vía residencial',
  service: 'vía de servicio',
  living_street: 'calle de convivencia',
  pedestrian: 'vía peatonal',
  footway: 'andén o sendero peatonal',
  cycleway: 'cicloruta',
  unclassified: 'vía local',
};

const SUPERFICIE: Readonly<Record<string, string>> = {
  asphalt: 'asfalto',
  concrete: 'concreto',
  paved: 'pavimentada',
  unpaved: 'sin pavimentar',
  gravel: 'grava',
  paving_stones: 'adoquín',
};

const SOL: Readonly<Record<string, string>> = { dia: 'De día', noche: 'De noche', crepusculo: 'Crepúsculo', amanecer: 'Amanecer', atardecer: 'Atardecer' };

export interface FilaContexto {
  readonly clave: string;
  readonly etiqueta: string;
  readonly valor: string;
  readonly disponible: boolean;
}

/** Filas en orden de lectura; `disponible = false` pinta «No disponible». */
export function filasContexto(c: ContextoHecho | null): FilaContexto[] {
  const fila = (clave: string, etiqueta: string, valor: string | null): FilaContexto => ({
    clave,
    etiqueta,
    valor: valor ?? NO_DISPONIBLE,
    disponible: valor !== null,
  });
  const via = c?.via;
  const nombreVia = via?.nombre ?? c?.direccion ?? null;
  const tipoVia = via?.tipo ? (VIA[via.tipo] ?? via.tipo) : null;
  const superficie = via?.superficie ? (SUPERFICIE[via.superficie] ?? via.superficie) : null;
  const dia =
    c?.esFestivo === true ? 'Festivo' : c?.esDiaHabil === true ? 'Día hábil' : c?.esDiaHabil === false ? 'Día no hábil' : null;
  const sol = c?.posicionSol
    ? `${SOL[c.posicionSol] ?? c.posicionSol}${c.elevacionSolarDeg !== null ? ` (sol a ${formatearNumero(c.elevacionSolarDeg, 0)}°)` : ''}`
    : null;
  const clima = c?.clima
    ? [
        describirClima(c.clima.codigo),
        c.clima.nubosidad !== null ? `nubosidad ${formatearNumero(c.clima.nubosidad, 0)} %` : null,
        c.clima.precipitacionMm !== null ? `precipitación ${formatearNumero(c.clima.precipitacionMm, 1)} mm` : null,
      ]
        .filter(Boolean)
        .join(' · ') || null
    : null;
  return [
    fila('via', 'Vía aproximada', nombreVia ? [nombreVia, tipoVia, superficie].filter(Boolean).join(' · ') : null),
    fila('barrio', 'Barrio y comuna', [c?.barrio, c?.comuna].filter(Boolean).join(' · ') || null),
    fila('hora', 'Hora local del hecho', c?.horaLocal ? c.horaLocal.slice(0, 5) : null),
    fila('dia', 'Tipo de día', dia),
    fila('sol', 'Luz', sol),
    fila('clima', 'Clima', clima),
  ];
}

export interface ResumenFuentes {
  readonly reales: number;
  readonly total: number;
  readonly simuladas: readonly string[];
}

const NOMBRE_FUENTE: Readonly<Record<string, string>> = {
  solar: 'posición solar',
  calendario: 'calendario de festivos',
  open_meteo: 'clima (Open-Meteo)',
  osm_overpass: 'vía (OpenStreetMap)',
  mapillary: 'imágenes de calle (Mapillary)',
};

export function nombreFuente(nombre: string): string {
  return NOMBRE_FUENTE[nombre] ?? nombre;
}

/** Cuántas fuentes respondieron con datos reales y cuáles fueron simuladas (fixture). */
export function resumenFuentes(c: ContextoHecho | null): ResumenFuentes {
  const fuentes = c?.fuentes ?? [];
  return {
    reales: fuentes.filter((f) => f.estado === 'real').length,
    total: fuentes.length,
    simuladas: fuentes.filter((f) => f.estado !== 'real').map((f) => nombreFuente(f.nombre)),
  };
}
