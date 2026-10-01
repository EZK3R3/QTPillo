/**
 * Lógica pura del alta de reglas de pico y placa desde Administración › Catálogos. Aquí no hay
 * Angular ni red: el borrador de pantalla (camelCase) se valida en el navegador, se compara con la
 * lista visible y se traduce a la fila snake_case que inserta `AdminService.crearRegla`. La base
 * vuelve a comprobar cada restricción (`reglas_pp_*`); forzar `verificado: false` es literal del CA:
 * toda regla nueva nace sin cotejar y aplicable (`aplica: true`), porque la aplicabilidad es una
 * decisión operativa posterior.
 */

export const TIPOS_VEHICULO = ['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro'] as const;
export const POSICIONES_DIGITO = ['ultimo', 'primero'] as const;
export const DIAS_SEMANA: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

export type TipoVehiculo = (typeof TIPOS_VEHICULO)[number];
export type PosicionDigito = (typeof POSICIONES_DIGITO)[number];

const TIPOS_VEHICULO_SET: ReadonlySet<string> = new Set(TIPOS_VEHICULO);
const POSICIONES_DIGITO_SET: ReadonlySet<string> = new Set(POSICIONES_DIGITO);

/** Borrador de pantalla (camelCase) de una regla nueva; nunca se hidrata desde una fila existente. */
export interface BorradorRegla {
  readonly ciudadId: string;
  readonly tipoVehiculo: string;
  readonly diaSemana: number;
  readonly digitosTexto: string;
  readonly posicionDigito: string;
  readonly horaInicio: string;
  readonly horaFin: string;
  readonly vigenteDesde: string;
  readonly vigenteHasta: string;
  readonly fuenteNormativa: string;
  readonly aplicaDiasNoHabiles: boolean;
  readonly exencionesTexto: string;
}

/** Identidad mínima para detectar un duplicado en la lista visible: ciudad, vehículo, día y desde. */
export interface ReglaExistente {
  readonly ciudadId: string;
  readonly tipoVehiculo: string;
  readonly diaSemana: number;
  readonly vigenteDesde: string;
}

/** Resultado del parseo de dígitos: los válidos (ordenados y sin repetir) y los errores en español. */
export interface DigitosParseados {
  readonly digitos: number[];
  readonly errores: string[];
}

/** Traduce `"6, 9"` o `"6 9"` a `[6, 9]`; colapsa duplicados y ordena ascendente. Vacío es `[]`. */
export function parsearDigitos(texto: string): DigitosParseados {
  const limpio = texto.trim();
  if (!limpio) return { digitos: [], errores: [] };
  const digitos: number[] = [];
  const errores: string[] = [];
  for (const parte of limpio.split(/[\s,]+/).filter((p) => p.length > 0)) {
    if (!/^\d+$/.test(parte)) {
      errores.push(`El valor «${parte}» no es un dígito válido: usa números del 0 al 9.`);
      continue;
    }
    const n = Number(parte);
    if (n > 9) {
      errores.push(`El dígito ${n} está fuera del rango 0–9.`);
      continue;
    }
    digitos.push(n);
  }
  return { digitos: [...new Set(digitos)].sort((a, b) => a - b), errores };
}

/** Excepciones separadas por comas; recorta espacios y descarta vacíos. Cadena vacía es `[]`. */
export function parsearExenciones(texto: string): string[] {
  return texto
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
}

/** Minutos desde medianoche de un `HH:MM` (acepta segundos opcionales); `null` si no es una hora válida. */
function minutosDeHora(hora: string): number | null {
  const coincidencia = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(hora.trim());
  if (!coincidencia) return null;
  const h = Number(coincidencia[1]);
  const min = Number(coincidencia[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Validación local antes de tocar la red: ciudad, tipo, día, posición, dígitos, horario, fechas y
 * fuente. Devuelve los mensajes en español; lista vacía significa que el borrador es registrable.
 */
export function validarRegla(borrador: BorradorRegla): string[] {
  const errores: string[] = [];
  if (!borrador.ciudadId.trim()) errores.push('Elige la ciudad de la regla.');
  if (!TIPOS_VEHICULO_SET.has(borrador.tipoVehiculo)) errores.push('Elige un tipo de vehículo de la lista.');
  if (!Number.isInteger(borrador.diaSemana) || borrador.diaSemana < 1 || borrador.diaSemana > 7) {
    errores.push('El día de la semana debe estar entre lunes (1) y domingo (7).');
  }
  if (!POSICIONES_DIGITO_SET.has(borrador.posicionDigito)) errores.push('Elige la posición del dígito: último o primero.');
  errores.push(...parsearDigitos(borrador.digitosTexto).errores);
  const inicio = minutosDeHora(borrador.horaInicio);
  const fin = minutosDeHora(borrador.horaFin);
  if (inicio === null || fin === null) errores.push('Indica un horario válido en formato HH:MM.');
  else if (fin <= inicio) errores.push('La hora de fin debe ser posterior a la hora de inicio.');
  if (!borrador.vigenteDesde.trim()) errores.push('Indica la fecha desde la que rige la regla.');
  else if (borrador.vigenteHasta.trim() && borrador.vigenteHasta <= borrador.vigenteDesde) {
    errores.push('La fecha hasta debe ser posterior a la fecha desde.');
  }
  if (!borrador.fuenteNormativa.trim()) errores.push('La fuente normativa no puede quedar vacía.');
  return errores;
}

/** `true` si ya hay una regla visible con la misma ciudad, vehículo, día y fecha desde. */
export function hayDuplicada(reglas: readonly ReglaExistente[], borrador: BorradorRegla): boolean {
  return reglas.some(
    (r) =>
      r.ciudadId === borrador.ciudadId &&
      r.tipoVehiculo === borrador.tipoVehiculo &&
      r.diaSemana === borrador.diaSemana &&
      r.vigenteDesde === borrador.vigenteDesde,
  );
}

/**
 * Fila snake_case exacta del INSERT. Las claves coinciden con las columnas de `reglas_pico_placa`
 * y `verificado` se fuerza a `false`: una regla sin dígitos solo es válida sin verificar
 * (`reglas_pp_digitos_no_vacio`). `aplica` se fuerza a `true`: toda regla nace aplicable.
 * `vigente_hasta` vacío es `null` (vigencia abierta).
 */
export interface NuevaReglaInput {
  readonly ciudad_id: string;
  readonly tipo_vehiculo: TipoVehiculo;
  readonly dia_semana: number;
  readonly posicion_digito: PosicionDigito;
  readonly digitos: number[];
  readonly hora_inicio: string;
  readonly hora_fin: string;
  readonly vigente_desde: string;
  readonly vigente_hasta: string | null;
  readonly fuente_normativa: string;
  readonly aplica_dias_no_habiles: boolean;
  readonly exenciones: string[];
  readonly verificado: false;
  readonly aplica: true;
}

export function aFilaRegla(borrador: BorradorRegla): NuevaReglaInput {
  return {
    ciudad_id: borrador.ciudadId,
    tipo_vehiculo: borrador.tipoVehiculo as TipoVehiculo,
    dia_semana: borrador.diaSemana,
    posicion_digito: borrador.posicionDigito as PosicionDigito,
    digitos: parsearDigitos(borrador.digitosTexto).digitos,
    hora_inicio: borrador.horaInicio,
    hora_fin: borrador.horaFin,
    vigente_desde: borrador.vigenteDesde,
    vigente_hasta: borrador.vigenteHasta.trim() ? borrador.vigenteHasta : null,
    fuente_normativa: borrador.fuenteNormativa,
    aplica_dias_no_habiles: borrador.aplicaDiasNoHabiles,
    exenciones: parsearExenciones(borrador.exencionesTexto),
    verificado: false,
    aplica: true,
  };
}
