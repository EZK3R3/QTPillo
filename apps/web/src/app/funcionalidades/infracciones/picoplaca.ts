import type { Database } from '@contratos/generated/database.types';

/**
 * Motor PURO de pico y placa del cliente. Sin Angular, sin red, sin almacenamiento: recibe la placa,
 * el tipo, el momento y las filas de `reglas_pico_placa` / `dias_no_habiles` tal como las entrega la
 * base y responde si la restricción aplica, citando la regla y su fuente. La placa solo vive en la
 * memoria de la llamada. `evaluarDigito` hace lo mismo a partir de un único dígito y su posición (recordatorio
 * del dispositivo, DA-41): no necesita ni conoce la placa.
 */

type Tablas = Database['public']['Tables'];

export type TipoVehiculo = Database['public']['Enums']['tipo_vehiculo'];
export type PosicionDigito = Database['public']['Enums']['posicion_digito'];

export type ReglaPicoPlaca = Pick<
  Tablas['reglas_pico_placa']['Row'],
  | 'ciudad_id'
  | 'tipo_vehiculo'
  | 'vigente_desde'
  | 'vigente_hasta'
  | 'dia_semana'
  | 'posicion_digito'
  | 'digitos'
  | 'hora_inicio'
  | 'hora_fin'
  | 'aplica'
  | 'aplica_dias_no_habiles'
  | 'exenciones'
  | 'fuente_normativa'
  | 'verificado'
>;

export type DiaNoHabil = Pick<
  Tablas['dias_no_habiles']['Row'],
  'fecha' | 'ciudad_id' | 'descripcion' | 'fuente_normativa' | 'verificado'
>;

export type CiudadPicoPlaca = Pick<Tablas['ciudades']['Row'], 'codigo_dane' | 'nombre' | 'timezone'>;

/** Conjunto cerrado de respuestas. */
export type MotivoPicoPlaca =
  | 'aplica'
  | 'digito_no_restringido'
  | 'fuera_de_horario'
  | 'dia_sin_restriccion'
  | 'dia_no_habil'
  | 'sin_regla_vigente'
  | 'placa_invalida'
  | 'tipo_no_regulado'
  /** Solo `evaluarDigito`: la regla del día decide por la otra posición (primer ↔ último dígito) o el dígito no es 0-9. */
  | 'digito_desconocido';

/**
 * Momento de la consulta. Un `Date` es un instante y se lleva a la zona de la ciudad; un texto
 * `YYYY-MM-DDTHH:mm[:ss]` es la hora de pared EN LA CIUDAD (lo que escribe la persona en el formulario),
 * de modo que el resultado no depende de la zona horaria del navegador.
 */
export type FechaHoraConsulta = Date | string;

export interface EntradaPicoPlaca {
  readonly placa: string;
  readonly tipoVehiculo: TipoVehiculo;
  readonly fechaHora: FechaHoraConsulta;
  readonly ciudad: CiudadPicoPlaca;
  readonly reglas: readonly ReglaPicoPlaca[];
  readonly diasNoHabiles: readonly DiaNoHabil[];
}

/** Entrada de `evaluarDigito`: un dígito (0-9) y la posición de la placa de la que salió; nunca la placa. */
export interface EntradaDigito {
  readonly digito: number;
  readonly posicion: PosicionDigito;
  readonly tipoVehiculo: TipoVehiculo;
  readonly fechaHora: FechaHoraConsulta;
  readonly ciudad: CiudadPicoPlaca;
  readonly reglas: readonly ReglaPicoPlaca[];
  readonly diasNoHabiles: readonly DiaNoHabil[];
}

/** Día y hora en la zona de la ciudad. `diaSemana` ISO: lunes = 1 … domingo = 7 (convención de la base). */
export interface MomentoLocal {
  readonly fecha: string;
  readonly diaSemana: number;
  readonly segundos: number;
  readonly hora: string;
}

export interface FranjaHoraria {
  readonly inicio: string;
  readonly fin: string;
}

export interface ResultadoPicoPlaca {
  readonly aplica: boolean;
  readonly motivo: MotivoPicoPlaca;
  readonly regla?: ReglaPicoPlaca;
  readonly franja?: FranjaHoraria;
  readonly fuente?: string;
  /** false si la regla (o el festivo que la suspende) está marcada `verificado = false` en la base. */
  readonly verificado: boolean;
  readonly exenciones: readonly string[];
  readonly digito?: number;
  readonly diaNoHabil?: DiaNoHabil;
  readonly momento: MomentoLocal;
}

export const ZONA_POR_DEFECTO = 'America/Bogota';

const PLACA_CARRO = /^[A-Z]{3}\d{3}$/;
const PLACA_MOTO = /^[A-Z]{3}\d{2}[A-Z]$/;

/**
 * Formato de placa por tipo. `null` = el tipo no lleva placa y no puede tener pico y placa.
 * `otro` acepta cualquiera de los dos formatos vigentes.
 */
export const FORMATOS_PLACA: Readonly<Record<TipoVehiculo, readonly RegExp[] | null>> = {
  carro: [PLACA_CARRO],
  taxi: [PLACA_CARRO],
  bus: [PLACA_CARRO],
  camion: [PLACA_CARRO],
  moto: [PLACA_MOTO],
  otro: [PLACA_CARRO, PLACA_MOTO],
  bicicleta: null,
};

/** Mayúsculas y sin espacios, guiones ni signos. No recorta la longitud: la validación decide. */
export function normalizarPlaca(texto: string): string {
  return (texto ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function placaValidaPara(placa: string, tipo: TipoVehiculo): boolean {
  const formatos = FORMATOS_PLACA[tipo];
  return !!formatos && formatos.some((f) => f.test(placa));
}

/** Dígito que decide la restricción: el primero o el último dígito numérico de la placa. */
export function extraerDigito(placa: string, posicion: PosicionDigito): number | null {
  const digitos = placa.replace(/\D/g, '');
  if (!digitos) return null;
  const caracter = posicion === 'primero' ? digitos[0] : digitos[digitos.length - 1];
  return caracter === undefined ? null : Number(caracter);
}

export function horaASegundos(hora: string): number {
  const [h = '0', m = '0', s = '0'] = hora.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/** Día ISO (lunes = 1) de una fecha civil `YYYY-MM-DD`, sin pasar por la zona del navegador. */
export function diaIsoDeFecha(fecha: string): number {
  const [a, m, d] = fecha.split('-').map(Number);
  const dia = new Date(Date.UTC(a ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return dia === 0 ? 7 : dia;
}

const HORA_DE_PARED = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const dos = (n: number) => String(n).padStart(2, '0');

/** Lleva la consulta a fecha, día ISO y segundos del día en la zona indicada. `null` si no es válida. */
export function momentoEnZona(fechaHora: FechaHoraConsulta, zona: string = ZONA_POR_DEFECTO): MomentoLocal | null {
  if (typeof fechaHora === 'string') {
    const m = HORA_DE_PARED.exec(fechaHora.trim());
    if (!m) return null;
    const [anio, mes, dia, h, min, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '00'].map(Number) as [
      number, number, number, number, number, number,
    ];
    const control = new Date(Date.UTC(anio, mes - 1, dia));
    if (control.getUTCMonth() !== mes - 1 || control.getUTCDate() !== dia || h > 23 || min > 59 || s > 59) return null;
    const fecha = `${anio}-${dos(mes)}-${dos(dia)}`;
    return { fecha, diaSemana: diaIsoDeFecha(fecha), segundos: h * 3600 + min * 60 + s, hora: `${dos(h)}:${dos(min)}` };
  }
  if (!(fechaHora instanceof Date) || Number.isNaN(fechaHora.getTime())) return null;
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(fechaHora);
  const valor = (tipo: Intl.DateTimeFormatPartTypes) => Number(partes.find((p) => p.type === tipo)?.value ?? 0);
  const fecha = `${valor('year')}-${dos(valor('month'))}-${dos(valor('day'))}`;
  const h = valor('hour') % 24;
  return {
    fecha,
    diaSemana: diaIsoDeFecha(fecha),
    segundos: h * 3600 + valor('minute') * 60 + valor('second'),
    hora: `${dos(h)}:${dos(valor('minute'))}`,
  };
}

/** Vigencia por fecha civil, ambos extremos inclusive. */
export function reglaVigenteEn(regla: Pick<ReglaPicoPlaca, 'vigente_desde' | 'vigente_hasta'>, fecha: string): boolean {
  return regla.vigente_desde <= fecha && (regla.vigente_hasta === null || fecha <= regla.vigente_hasta);
}

export function diaNoHabilDe(
  fecha: string,
  ciudadId: string,
  dias: readonly DiaNoHabil[],
): DiaNoHabil | undefined {
  return dias.find((d) => d.fecha === fecha && (d.ciudad_id === null || d.ciudad_id === ciudadId));
}

/**
 * Reglas de la ciudad y el tipo vigentes en una fecha; si dos cubren el mismo día gana la más reciente.
 * Excluye la decisión operativa «No aplica» (`aplica === false`): una regla no aplicable nunca participa
 * de la lectura, aunque sus fechas incluyan el día. `undefined` se trata como aplicable para tolerar
 * fixtures o filas previas sin el campo. Es el único punto de estrangulamiento: cubre `evaluarConDigito`
 * y `semanaDePicoPlaca` sin duplicar la decisión.
 */
export function reglasVigentes(
  reglas: readonly ReglaPicoPlaca[],
  ciudadId: string,
  tipo: TipoVehiculo,
  fecha: string,
): ReglaPicoPlaca[] {
  return reglas
    .filter((r) => r.ciudad_id === ciudadId && r.tipo_vehiculo === tipo && reglaVigenteEn(r, fecha) && r.aplica !== false)
    .sort((a, b) => (a.vigente_desde < b.vigente_desde ? 1 : a.vigente_desde > b.vigente_desde ? -1 : 0));
}

/**
 * Evalúa la restricción. Orden de las respuestas:
 * tipo sin placa → placa inválida → tipo sin reglas en la ciudad → sin regla vigente en la fecha →
 * día sin restricción → festivo que la suspende → dígito no restringido → fuera de la franja → aplica.
 * La franja es semiabierta: aplica desde `hora_inicio` inclusive hasta `hora_fin` exclusive.
 *
 * @throws RangeError si `fechaHora` no es una fecha válida.
 */
export function evaluarPicoPlaca(entrada: EntradaPicoPlaca): ResultadoPicoPlaca {
  const momento = momentoDe(entrada);
  const placa = normalizarPlaca(entrada.placa);
  if (FORMATOS_PLACA[entrada.tipoVehiculo] === null) return { ...sinRegla(momento), motivo: 'tipo_no_regulado' };
  if (!placaValidaPara(placa, entrada.tipoVehiculo)) return { ...sinRegla(momento), motivo: 'placa_invalida' };
  return evaluarConDigito(entrada, momento, (posicion) => extraerDigito(placa, posicion) ?? undefined);
}

/**
 * Misma evaluación que `evaluarPicoPlaca` a partir de un dígito y su posición (DA-41). Si la regla del día decide por
 * la otra posición, o el dígito no es un entero 0-9, responde `digito_desconocido` en lugar de adivinar.
 *
 * @throws RangeError si `fechaHora` no es una fecha válida.
 */
export function evaluarDigito(entrada: EntradaDigito): ResultadoPicoPlaca {
  const momento = momentoDe(entrada);
  if (FORMATOS_PLACA[entrada.tipoVehiculo] === null) return { ...sinRegla(momento), motivo: 'tipo_no_regulado' };
  const valido = Number.isInteger(entrada.digito) && entrada.digito >= 0 && entrada.digito <= 9;
  return evaluarConDigito(entrada, momento, (posicion) => (valido && posicion === entrada.posicion ? entrada.digito : undefined), true);
}

function momentoDe(entrada: Pick<EntradaPicoPlaca, 'fechaHora' | 'ciudad'>): MomentoLocal {
  const momento = momentoEnZona(entrada.fechaHora, entrada.ciudad.timezone || ZONA_POR_DEFECTO);
  if (!momento) throw new RangeError('fecha_hora_invalida');
  return momento;
}

function sinRegla(momento: MomentoLocal) {
  return { aplica: false, verificado: false, exenciones: [] as readonly string[], momento };
}

/**
 * Núcleo común (el tipo lleva placa y, si hay placa, es válida): reglas → día → festivo → dígito → franja.
 * `digitoPara(posicion)` da el dígito que decide según la posición de la regla del día; con `desconocidoSiFalta`
 * un dígito ausente es `digito_desconocido` (recordatorio) y no `digito_no_restringido` (placa sin ese dígito).
 */
function evaluarConDigito(
  entrada: Pick<EntradaPicoPlaca, 'tipoVehiculo' | 'ciudad' | 'reglas' | 'diasNoHabiles'>,
  momento: MomentoLocal,
  digitoPara: (posicion: PosicionDigito) => number | undefined,
  desconocidoSiFalta = false,
): ResultadoPicoPlaca {
  const { tipoVehiculo, ciudad, reglas, diasNoHabiles } = entrada;
  const sinReglaDelMomento = sinRegla(momento);

  const delTipo = reglas.filter((r) => r.ciudad_id === ciudad.codigo_dane && r.tipo_vehiculo === tipoVehiculo);
  if (delTipo.length === 0) return { ...sinReglaDelMomento, motivo: 'tipo_no_regulado' };

  const vigentes = reglasVigentes(reglas, ciudad.codigo_dane, tipoVehiculo, momento.fecha);
  if (vigentes.length === 0) return { ...sinReglaDelMomento, motivo: 'sin_regla_vigente' };

  const regla = vigentes.find((r) => r.dia_semana === momento.diaSemana);
  if (!regla) {
    return {
      ...sinReglaDelMomento,
      motivo: 'dia_sin_restriccion',
      fuente: vigentes[0]?.fuente_normativa,
      verificado: vigentes.every((r) => r.verificado),
    };
  }

  const digito = digitoPara(regla.posicion_digito);
  const comun = {
    regla,
    franja: { inicio: regla.hora_inicio, fin: regla.hora_fin },
    fuente: regla.fuente_normativa,
    verificado: regla.verificado,
    exenciones: regla.exenciones,
    digito,
    momento,
  };

  if (!regla.aplica_dias_no_habiles) {
    const festivo = diaNoHabilDe(momento.fecha, ciudad.codigo_dane, diasNoHabiles);
    if (festivo) {
      return {
        ...comun,
        aplica: false,
        motivo: 'dia_no_habil',
        diaNoHabil: festivo,
        verificado: regla.verificado && festivo.verificado,
      };
    }
  }

  if (digito === undefined && desconocidoSiFalta) return { ...comun, aplica: false, motivo: 'digito_desconocido' };
  if (digito === undefined || !regla.digitos.includes(digito)) {
    return { ...comun, aplica: false, motivo: 'digito_no_restringido' };
  }

  if (momento.segundos < horaASegundos(regla.hora_inicio) || momento.segundos >= horaASegundos(regla.hora_fin)) {
    return { ...comun, aplica: false, motivo: 'fuera_de_horario' };
  }

  return { ...comun, aplica: true, motivo: 'aplica' };
}

/** Un día de la vista semanal: la regla vigente ese día (si hay) y el festivo de esa fecha (si hay). */
export interface DiaDeSemana {
  readonly diaSemana: number;
  readonly fecha: string;
  readonly regla?: ReglaPicoPlaca;
  readonly diaNoHabil?: DiaNoHabil;
}

/** Suma días a una fecha civil sin pasar por la zona del navegador. */
export function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a ?? 1970, (m ?? 1) - 1, (d ?? 1) + dias));
  return `${f.getUTCFullYear()}-${dos(f.getUTCMonth() + 1)}-${dos(f.getUTCDate())}`;
}

/** Fecha del día ISO `diaSemana` dentro de la semana (lunes a domingo) que contiene `fecha`. */
export function fechaDelDiaEnSemana(fecha: string, diaSemana: number): string {
  return sumarDias(fecha, diaSemana - diaIsoDeFecha(fecha));
}

/** Los siete días de la semana de `fecha` con la regla vigente de cada uno para la ciudad y el tipo. */
export function semanaDePicoPlaca(
  fecha: string,
  ciudadId: string,
  tipo: TipoVehiculo,
  reglas: readonly ReglaPicoPlaca[],
  diasNoHabiles: readonly DiaNoHabil[],
): DiaDeSemana[] {
  return [1, 2, 3, 4, 5, 6, 7].map((diaSemana) => {
    const fechaDia = fechaDelDiaEnSemana(fecha, diaSemana);
    const regla = reglasVigentes(reglas, ciudadId, tipo, fechaDia).find((r) => r.dia_semana === diaSemana);
    return { diaSemana, fecha: fechaDia, regla, diaNoHabil: diaNoHabilDe(fechaDia, ciudadId, diasNoHabiles) };
  });
}
