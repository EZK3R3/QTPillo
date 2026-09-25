/**
 * Escenarios de demostración de la galería (DA-61, modo demo). Datos puros: cada escenario fija la ubicación, la
 * precisión declarada y el momento de la captura (los tres con procedencia `generado`) y viaja como
 * `metadatos_captura.v1.escenario_demo`. La lógica que resuelve el momento contra el reloj está en `galeria.logica.ts`.
 *
 * Fuente de los datos: el catálogo normativo sembrado en la base (supabase/migrations lote 21,
 * `20260908002100_21_datos_ciudades_pico_placa.sql`):
 * - `ciudades`: solo Medellín (05001) está activa y tiene polígono (la caja envolvente aproximada del Valle de Aburrá,
 *   lon −75,70..−75,47 y lat 6,13..6,38); Bogotá (11001) y Cali (76001) están inactivas y sin polígono, así que un
 *   reporte allí queda con `ciudad_id` nulo (el geofence de `reportes_antes_insert` no las asigna).
 * - `reglas_pico_placa`: Medellín 2026-II (vigente del 2026-08-03 al 2026-12-31), de lunes a viernes de 05:00 a 20:00,
 *   sin aplicar en días no hábiles, exentos eléctricos e híbridos y con `verificado = false` («Regla sin cotejar»):
 *   carros por el último dígito y motos por el primero; lunes 1 y 7, martes 0 y 3, miércoles 4 y 6, jueves 5 y 9,
 *   viernes 2 y 8.
 * - `dias_no_habiles`: el 2026-08-17 (lunes) es la Asunción de la Virgen trasladada, verificado.
 *
 * Los puntos son lugares públicos aproximados (no direcciones de personas). `espera` dice qué HECHOS recibe el pipeline
 * con cada escenario; nunca promete qué concluirán la IA, el anti-fraude ni el validador: la placa, el tipo de vehículo
 * y la infracción salen de la foto, no del escenario. Una foto de galería es `origen_captura = galeria` en todos.
 */

/** Día ISO de la semana: 1 = lunes … 7 = domingo. */
export type DiaSemana = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Momento de la captura en hora de Colombia (America/Bogota, −05:00, sin horario de verano). */
export type MomentoEscenario =
  /** El último `dia` de la semana (hoy incluido si la hora ya pasó) a la hora `HH:MM`. */
  | { readonly tipo: 'ultimo_dia_semana'; readonly dia: DiaSemana; readonly hora: string }
  /** Hace `dias` días a la hora `HH:MM`. */
  | { readonly tipo: 'hace_dias'; readonly dias: number; readonly hora: string }
  /** Fecha y hora fijas `YYYY-MM-DDTHH:MM:SS` (siempre pasadas). */
  | { readonly tipo: 'fecha_fija'; readonly local: string };

export interface EscenarioDemo {
  /** `metadatos_captura.v1.escenario_demo` (^[a-z0-9_]{3,40}$). */
  readonly clave: string;
  readonly titulo: string;
  /** Qué muestra, en una frase para quien presenta la demo. */
  readonly descripcion: string;
  readonly ubicacion: { readonly lat: number; readonly lon: number };
  /** Precisión horizontal declarada en metros (≤ 100: el contexto geotemporal la acepta). */
  readonly precision_m: number;
  readonly momento: MomentoEscenario;
  /** `codigo_dane` que asignará el geofence de la base, o null si el punto cae fuera de toda ciudad activa. */
  readonly ciudad_esperada: string | null;
  /** Hechos que recibe el pipeline (documentación; no se muestra al ciudadano como promesa). */
  readonly espera: string;
}

export const ESCENARIOS_DEMO: readonly EscenarioDemo[] = [
  {
    clave: 'mde_centro_habil_pico',
    titulo: 'Medellín · Centro · miércoles 7:30 a. m.',
    descripcion: 'Día hábil en hora pico: la regla de pico y placa del miércoles está en su horario.',
    ubicacion: { lat: 6.2502, lon: -75.5685 },
    precision_m: 8,
    momento: { tipo: 'ultimo_dia_semana', dia: 3, hora: '07:30' },
    ciudad_esperada: '05001',
    espera:
      'ciudad 05001; miércoles hábil a las 07:30, dentro de 05:00-20:00: la regla del miércoles (carros último dígito ' +
      '4 y 6, motos primer dígito 4 y 6) se evalúa contra la placa que se lea en la foto, sin cotejar (verificado = false).',
  },
  {
    clave: 'mde_poblado_domingo',
    titulo: 'Medellín · El Poblado · domingo 11:00 a. m.',
    descripcion: 'Fin de semana: no hay regla de pico y placa para ese día.',
    ubicacion: { lat: 6.2088, lon: -75.5677 },
    precision_m: 10,
    momento: { tipo: 'ultimo_dia_semana', dia: 7, hora: '11:00' },
    ciudad_esperada: '05001',
    espera: 'ciudad 05001; domingo: no hay fila de reglas_pico_placa para el día 7, así que pico y placa no aplica.',
  },
  {
    clave: 'mde_laureles_noche',
    titulo: 'Medellín · Laureles · jueves 9:30 p. m.',
    descripcion: 'De noche y fuera del horario de pico y placa (05:00-20:00).',
    ubicacion: { lat: 6.2447, lon: -75.5913 },
    precision_m: 15,
    momento: { tipo: 'ultimo_dia_semana', dia: 4, hora: '21:30' },
    ciudad_esperada: '05001',
    espera:
      'ciudad 05001; jueves hábil a las 21:30, fuera de 05:00-20:00: pico y placa no aplica; el contexto calcula la ' +
      'posición del sol para ese instante (bajo el horizonte).',
  },
  {
    clave: 'mde_festivo_asuncion',
    titulo: 'Medellín · Estadio · festivo 17 de agosto de 2026, 10:00 a. m.',
    descripcion: 'Lunes festivo: la regla del lunes existe pero no se aplica en días no hábiles.',
    ubicacion: { lat: 6.2566, lon: -75.5903 },
    precision_m: 10,
    momento: { tipo: 'fecha_fija', local: '2026-08-17T10:00:00' },
    ciudad_esperada: '05001',
    espera:
      'ciudad 05001; 2026-08-17 es festivo (dias_no_habiles, verificado) y aplica_dias_no_habiles = false: pico y placa ' +
      'no aplica aunque sea lunes (dígitos 1 y 7). La captura es de hace más de un mes respecto a recibido_en.',
  },
  {
    clave: 'bogota_sin_cobertura',
    titulo: 'Bogotá · Plaza de Bolívar · martes 10:00 a. m.',
    descripcion: 'Ciudad del catálogo sin cobertura activa: el reporte queda sin ciudad asignada.',
    ubicacion: { lat: 4.5981, lon: -74.076 },
    precision_m: 10,
    momento: { tipo: 'ultimo_dia_semana', dia: 2, hora: '10:00' },
    ciudad_esperada: null,
    espera:
      'ciudad_id nulo: Bogotá está inactiva y sin polígono en el catálogo; la señal gps_en_ciudad lo registra y no hay ' +
      'regla de pico y placa que evaluar.',
  },
  {
    clave: 'mde_hace_tres_dias',
    titulo: 'Medellín · Estación Poblado · hace 3 días, 5:45 p. m.',
    descripcion: 'Captura antigua: entre la hora de la foto y la recepción pasan días.',
    ubicacion: { lat: 6.2127, lon: -75.578 },
    precision_m: 12,
    momento: { tipo: 'hace_dias', dias: 3, hora: '17:45' },
    ciudad_esperada: '05001',
    espera:
      'ciudad 05001; capturado_en unas 72 h antes de recibido_en: el contexto (clima, sol, día hábil) y pico y placa se ' +
      'evalúan para el instante declarado y el backoffice muestra la diferencia con la recepción.',
  },
];

/** Ciudad del catálogo (lote 21) con su centro y, si la tiene, la caja envolvente de su polígono. */
export interface CiudadCatalogo {
  readonly codigo_dane: string;
  readonly nombre: string;
  readonly centro: { readonly lat: number; readonly lon: number };
  readonly activa: boolean;
  readonly limite: { readonly oeste: number; readonly sur: number; readonly este: number; readonly norte: number } | null;
}

export const CIUDADES_CATALOGO: readonly CiudadCatalogo[] = [
  {
    codigo_dane: '05001',
    nombre: 'Medellín',
    centro: { lat: 6.2442, lon: -75.5812 },
    activa: true,
    limite: { oeste: -75.7, sur: 6.13, este: -75.47, norte: 6.38 },
  },
  { codigo_dane: '11001', nombre: 'Bogotá D.C.', centro: { lat: 4.711, lon: -74.0721 }, activa: false, limite: null },
  { codigo_dane: '76001', nombre: 'Cali', centro: { lat: 3.4516, lon: -76.532 }, activa: false, limite: null },
];

/**
 * Precisión declarada cuando la persona solo dice la ciudad (su centro): 5 km. Es honesta con lo que se sabe y queda
 * por encima de los 100 m que el contexto geotemporal exige para calcular dirección, barrio o posición del sol.
 */
export const PRECISION_CIUDAD_M = 5000;
