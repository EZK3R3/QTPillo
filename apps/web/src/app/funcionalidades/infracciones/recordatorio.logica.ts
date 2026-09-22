import { Constants } from '@contratos/generated/database.types';

import {
  extraerDigito,
  normalizarPlaca,
  placaValidaPara,
  reglasVigentes,
  type CiudadPicoPlaca,
  type PosicionDigito,
  type ReglaPicoPlaca,
  type ResultadoPicoPlaca,
  type TipoVehiculo,
} from './picoplaca';

/**
 * Recordatorio de pico y placa del dispositivo (DA-40). Lógica PURA: qué se guarda, cómo se valida lo leído y qué se
 * le dice a la persona. Se guarda UN dígito, su posición, el tipo de vehículo y la ciudad; NUNCA la placa (dos dígitos
 * o la placa cifrada en el mismo origen permitirían reconstruirla). Es opcional y se borra con «Olvidar».
 */

export const CLAVE_RECORDATORIO = 'qtpillo.picoplaca.recordatorio';

export interface RecordatorioDigito {
  readonly digito: number;
  readonly posicion: PosicionDigito;
  readonly tipo_vehiculo: TipoVehiculo;
  /** Código DANE de la ciudad (5 dígitos). */
  readonly ciudad: string;
}

/** Las únicas claves que puede tener el objeto guardado, en este orden. */
export const CLAVES_RECORDATORIO = ['digito', 'posicion', 'tipo_vehiculo', 'ciudad'] as const;

const POSICIONES: readonly string[] = Constants.public.Enums.posicion_digito;
const TIPOS: readonly string[] = Constants.public.Enums.tipo_vehiculo;
const DANE = /^\d{5}$/;

/**
 * Fallo cerrado: solo un objeto con EXACTAMENTE las 4 claves, dígito entero 0-9, posición y tipo del enum (la bicicleta
 * no lleva placa) y ciudad con código DANE. Cualquier otra cosa (clave de más, placa, tipos cambiados) es inválida.
 */
export function esRecordatorioValido(valor: unknown): valor is RecordatorioDigito {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return false;
  const claves = Object.keys(valor);
  if (claves.length !== CLAVES_RECORDATORIO.length || !CLAVES_RECORDATORIO.every((c) => claves.includes(c))) return false;
  const r = valor as Record<string, unknown>;
  return (
    typeof r['digito'] === 'number' &&
    Number.isInteger(r['digito']) &&
    r['digito'] >= 0 &&
    r['digito'] <= 9 &&
    typeof r['posicion'] === 'string' &&
    POSICIONES.includes(r['posicion']) &&
    typeof r['tipo_vehiculo'] === 'string' &&
    TIPOS.includes(r['tipo_vehiculo']) &&
    r['tipo_vehiculo'] !== 'bicicleta' &&
    typeof r['ciudad'] === 'string' &&
    DANE.test(r['ciudad'])
  );
}

/** Copia con solo las 4 claves (nunca se guarda lo que no sea esto). */
export function normalizarRecordatorio(r: RecordatorioDigito): RecordatorioDigito {
  return { digito: r.digito, posicion: r.posicion, tipo_vehiculo: r.tipo_vehiculo, ciudad: r.ciudad };
}

/** Texto leído del almacenamiento → recordatorio, o `null` si falta, no es JSON o no pasa la validación. */
export function leerRecordatorio(texto: string | null | undefined): RecordatorioDigito | null {
  if (!texto) return null;
  try {
    const valor: unknown = JSON.parse(texto);
    return esRecordatorioValido(valor) ? normalizarRecordatorio(valor) : null;
  } catch {
    return null;
  }
}

export function serializarRecordatorio(r: RecordatorioDigito): string {
  return JSON.stringify(normalizarRecordatorio(r));
}

export function mismoRecordatorio(a: RecordatorioDigito | null, b: RecordatorioDigito | null): boolean {
  if (!a || !b) return a === b;
  return CLAVES_RECORDATORIO.every((c) => a[c] === b[c]);
}

export interface ConsultaParaRecordar {
  readonly placa: string;
  readonly tipoVehiculo: TipoVehiculo;
  readonly ciudad: CiudadPicoPlaca;
  readonly reglas: readonly ReglaPicoPlaca[];
  /** Fecha civil de la consulta: decide qué regla vigente fija la posición del dígito. */
  readonly fecha: string;
}

/**
 * Lo que se ofrece recordar tras una consulta válida: el dígito que usa la regla de la ciudad para ese tipo (la vigente
 * en la fecha; si no hay, la más reciente del tipo). `null` si la placa no es válida o el tipo no tiene reglas: no hay
 * nada útil que recordar. La placa solo se usa para extraer el dígito y no sale de esta llamada.
 */
export function recordatorioDesdeConsulta(consulta: ConsultaParaRecordar): RecordatorioDigito | null {
  const placa = normalizarPlaca(consulta.placa);
  if (!placaValidaPara(placa, consulta.tipoVehiculo)) return null;
  const ciudad = consulta.ciudad.codigo_dane;
  const regla =
    reglasVigentes(consulta.reglas, ciudad, consulta.tipoVehiculo, consulta.fecha)[0] ??
    [...consulta.reglas]
      .filter((r) => r.ciudad_id === ciudad && r.tipo_vehiculo === consulta.tipoVehiculo)
      .sort((a, b) => (a.vigente_desde < b.vigente_desde ? 1 : -1))[0];
  if (!regla) return null;
  const digito = extraerDigito(placa, regla.posicion_digito);
  if (digito === null) return null;
  return { digito, posicion: regla.posicion_digito, tipo_vehiculo: consulta.tipoVehiculo, ciudad };
}

/** `restringe`: aplica ahora · `hoy`: aplica hoy pero fuera de la franja · `libre` · `neutral` (sin datos). */
export type TonoRecordatorio = 'restringe' | 'hoy' | 'libre' | 'neutral';

export interface MensajeRecordatorio {
  readonly tono: TonoRecordatorio;
  readonly titulo: string;
  readonly detalle: string;
}

/** Estado de la carga del catálogo, tal como lo expone `CatalogoService`. */
export type EstadoCatalogo = 'inicial' | 'cargando' | 'listo' | 'error' | 'sin_conexion' | 'sin_configurar';

/** `07:00:00` → `7:00`. */
export function horaCorta(hora: string): string {
  const [h = '0', m = '00'] = hora.split(':');
  return `${Number(h)}:${m.padStart(2, '0')}`;
}

const TIPO_LEGIBLE: Readonly<Record<TipoVehiculo, string>> = {
  carro: 'carro',
  moto: 'moto',
  taxi: 'taxi',
  bus: 'bus',
  camion: 'camión',
  bicicleta: 'bicicleta',
  otro: 'vehículo',
};

export function tipoLegible(tipo: TipoVehiculo): string {
  return TIPO_LEGIBLE[tipo];
}

/**
 * Texto del recordatorio en la portada (S9), sin placa: solo el dígito, el horario y la ciudad. Sin catálogo (sin red o
 * sin configurar) → «Sin conexión para consultar»; mientras carga → neutro.
 */
export function mensajeRecordatorio(
  estado: EstadoCatalogo,
  resultado: ResultadoPicoPlaca | null,
  recordatorio: RecordatorioDigito,
  nombreCiudad: string,
): MensajeRecordatorio {
  const d = recordatorio.digito;
  if (estado === 'inicial' || estado === 'cargando') {
    return { tono: 'neutral', titulo: 'Consultando el pico y placa de hoy…', detalle: `Tu dígito ${d} está guardado en este teléfono.` };
  }
  if (estado !== 'listo') {
    return { tono: 'neutral', titulo: 'Sin conexión para consultar', detalle: `Tu dígito ${d} sigue guardado: lo revisamos cuando vuelva la conexión.` };
  }
  const franja = resultado?.franja ? `de ${horaCorta(resultado.franja.inicio)} a ${horaCorta(resultado.franja.fin)}` : '';
  switch (resultado?.motivo) {
    case 'aplica':
      return { tono: 'restringe', titulo: `Hoy tu dígito ${d} tiene pico y placa ${franja}`, detalle: `La restricción está vigente ahora en ${nombreCiudad}.` };
    case 'fuera_de_horario':
      return { tono: 'hoy', titulo: `Hoy tu dígito ${d} tiene pico y placa ${franja}`, detalle: 'En este momento estás fuera de ese horario.' };
    case 'digito_no_restringido':
    case 'dia_sin_restriccion':
      return { tono: 'libre', titulo: 'Hoy no tienes pico y placa', detalle: `Tu dígito ${d} puede circular hoy en ${nombreCiudad}.` };
    case 'dia_no_habil':
      return {
        tono: 'libre',
        titulo: 'Hoy no tienes pico y placa: es festivo',
        detalle: resultado.diaNoHabil?.descripcion ? `${resultado.diaNoHabil.descripcion}. La restricción no aplica.` : 'La restricción no aplica.',
      };
    default:
      return { tono: 'neutral', titulo: 'No encontramos una regla vigente para hoy', detalle: 'Revisa el detalle en la consulta de pico y placa.' };
  }
}
