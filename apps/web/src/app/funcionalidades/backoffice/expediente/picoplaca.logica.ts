import { horaASegundos, momentoEnZona, semanaDePicoPlaca } from '../../infracciones/picoplaca';
import type { DetalleMotor } from '../propuestas.logica';
import type { DatosPicoPlaca } from './modelo';

/**
 * Pico y placa explicado (T14): una frase con el dígito, el día, la hora local, si era hábil, la regla de ese día y
 * el veredicto del motor; una semana con los dígitos restringidos por día y una barra de 24 h con la franja y el
 * momento de la captura. Reutiliza el motor puro del catálogo (`infracciones/picoplaca.ts`). La placa no se usa:
 * solo el dígito que informó el motor.
 */

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const DIAS_CORTOS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DIA_SEGUNDOS = 86_400;

export interface DiaPicoPlaca {
  readonly diaSemana: number;
  readonly etiqueta: string;
  readonly fecha: string;
  /** Dígitos restringidos ese día (`null` = sin regla). */
  readonly digitos: readonly number[] | null;
  readonly horario: string | null;
  readonly esCaptura: boolean;
  /** Descripción del festivo, si lo es. */
  readonly noHabil: string | null;
  /** El dígito del vehículo está restringido ese día. */
  readonly incluyeDigito: boolean;
}

export interface BarraHoraria {
  /** Franja restringida del día de la captura, en % de las 24 h. */
  readonly inicio: number;
  readonly fin: number;
  /** Momento de la captura en % de las 24 h. */
  readonly captura: number;
  readonly dentro: boolean;
}

export interface ExplicacionPicoPlaca {
  readonly frase: string;
  readonly aplica: boolean | null;
  readonly verificada: boolean | null;
  readonly exento: boolean | null;
  readonly digito: number | null;
  readonly semana: readonly DiaPicoPlaca[];
  readonly barra: BarraHoraria | null;
  readonly tipo: string | null;
  /** El tipo sale de lo declarado por el ciudadano (o se asumió automóvil). */
  readonly tipoAsumido: boolean;
  readonly fuente: string | null;
}

const hhmm = (hora: string) => hora.slice(0, 5);

/**
 * `detalle` es el del motor de reglas (puede faltar si solo el VLM propuso C.14); `datos` las reglas y festivos de la
 * semana; `instante` el momento del hecho (contexto) o de la captura.
 */
export function explicarPicoPlaca(detalle: DetalleMotor | null, datos: DatosPicoPlaca | null, instante: string | null): ExplicacionPicoPlaca | null {
  if (!detalle && !datos) return null;
  const momento = instante ? momentoEnZona(new Date(instante)) : null;
  const digito = detalle?.digito ?? null;
  const posicion = detalle?.posicionDigito ?? 'ultimo';
  const diaSemana = detalle?.diaSemana ?? momento?.diaSemana ?? null;
  const hora = detalle?.horaLocal ? hhmm(detalle.horaLocal) : (momento?.hora ?? null);

  const dias = datos && momento ? semanaDePicoPlaca(momento.fecha, datos.ciudadId, datos.tipo, datos.reglas, datos.diasNoHabiles) : [];
  const semana: DiaPicoPlaca[] = dias.map((d) => ({
    diaSemana: d.diaSemana,
    etiqueta: DIAS_CORTOS[d.diaSemana] ?? '',
    fecha: d.fecha,
    digitos: d.regla ? [...d.regla.digitos].sort((a, b) => a - b) : null,
    horario: d.regla ? `${hhmm(d.regla.hora_inicio)}–${hhmm(d.regla.hora_fin)}` : null,
    esCaptura: d.fecha === momento?.fecha,
    noHabil: d.diaNoHabil?.descripcion ?? null,
    incluyeDigito: digito !== null && !!d.regla?.digitos.includes(digito),
  }));

  const hoy = semana.find((d) => d.esCaptura) ?? null;
  const reglaHoy = dias.find((d) => d.fecha === momento?.fecha)?.regla;
  const barra: BarraHoraria | null =
    reglaHoy && momento
      ? {
          inicio: (horaASegundos(reglaHoy.hora_inicio) / DIA_SEGUNDOS) * 100,
          fin: (horaASegundos(reglaHoy.hora_fin) / DIA_SEGUNDOS) * 100,
          captura: (momento.segundos / DIA_SEGUNDOS) * 100,
          dentro: momento.segundos >= horaASegundos(reglaHoy.hora_inicio) && momento.segundos < horaASegundos(reglaHoy.hora_fin),
        }
      : null;

  const partes: string[] = [];
  partes.push(
    digito !== null
      ? `Placa ${posicion === 'primero' ? 'que empieza por' : 'terminada en'} ${digito}`
      : 'El motor no informó el dígito de la placa: cotéjalo en la evidencia',
  );
  if (diaSemana && hora) {
    const habil = detalle?.esDiaHabil ?? (hoy ? hoy.noHabil === null : null);
    partes.push(
      `el ${DIAS[diaSemana]}${hoy ? ` ${Number(hoy.fecha.slice(8))}` : ''} a las ${hora}${habil === null ? '' : habil ? ', día hábil' : `, día no hábil${hoy?.noHabil ? ` (${hoy.noHabil})` : ''}`}`,
    );
  }
  if (hoy) {
    partes.push(
      hoy.digitos ? `ese día la restricción es para ${hoy.digitos.join(', ')} de ${hoy.horario?.replace('–', ' a ')}` : 'ese día no hay restricción',
    );
  }
  const veredicto =
    detalle?.exento === true
      ? 'vehículo exento: no aplica'
      : detalle?.aplica === true
        ? 'el motor dice que la restricción APLICA'
        : detalle?.aplica === false
          ? `el motor dice que NO aplica${detalle.motivo ? ` (${detalle.motivo})` : ''}`
          : 'sin veredicto del motor de reglas';
  partes.push(veredicto);

  return {
    frase: `${partes.join('; ')}${detalle?.reglaVerificada === false ? '. Regla sin cotejar con el decreto: ninguna sanción automática' : ''}.`.replace(/^./, (c) => c.toUpperCase()),
    aplica: detalle?.aplica ?? null,
    verificada: detalle?.reglaVerificada ?? null,
    exento: detalle?.exento ?? null,
    digito,
    semana,
    barra,
    tipo: datos?.tipo ?? null,
    tipoAsumido: datos ? !datos.tipoDeclarado : false,
    fuente: reglaHoy?.fuente_normativa ?? null,
  };
}
