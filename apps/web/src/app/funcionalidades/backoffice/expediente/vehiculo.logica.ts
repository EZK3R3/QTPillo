import type { EvidenciaOriginal, ExpedienteCompleto, VehiculoExpediente } from '../servicios/expediente.service';
import type { HechoVisual } from './modelo';

/**
 * Vehículo objetivo (T14): qué vehículo se denuncia según cada fuente —lo que declaró el ciudadano, lo que eligió el
 * detector del dispositivo, lo que vio el análisis y lo que extrajo NeuroCNT— con coincidencias y discrepancias, y el
 * recorte ampliado («lupa») de la redactada alrededor del objetivo. Todo en coordenadas normalizadas 0..1.
 */

export type FamiliaVehiculo = 'automovil' | 'moto' | 'bus' | 'camion' | 'bicicleta' | 'otro';

export const ETIQUETA_FAMILIA: Readonly<Record<FamiliaVehiculo, string>> = {
  automovil: 'Automóvil',
  moto: 'Motocicleta',
  bus: 'Bus',
  camion: 'Camión',
  bicicleta: 'Bicicleta',
  otro: 'Otro',
};

/** Vocabularios de cada fuente → familia común: `tipo_vehiculo` (base), clases COCO del detector y NeuroCNT. */
const FAMILIA: Readonly<Record<string, FamiliaVehiculo>> = {
  carro: 'automovil',
  taxi: 'automovil',
  car: 'automovil',
  automovil: 'automovil',
  moto: 'moto',
  motorcycle: 'moto',
  motocicleta: 'moto',
  bus: 'bus',
  camion: 'camion',
  truck: 'camion',
  bicicleta: 'bicicleta',
  bicycle: 'bicicleta',
  otro: 'otro',
};

export function familiaVehiculo(valor: string | null | undefined): FamiliaVehiculo | null {
  return valor ? (FAMILIA[valor.trim().toLowerCase()] ?? null) : null;
}

export type FuenteTipo = 'declarado' | 'dispositivo' | 'analisis' | 'neurocnt';

export const ETIQUETA_FUENTE_TIPO: Readonly<Record<FuenteTipo, string>> = {
  declarado: 'Declarado por el ciudadano',
  dispositivo: 'Detector del dispositivo',
  analisis: 'Análisis del servidor',
  neurocnt: 'Análisis visual adicional',
};

export interface LecturaTipo {
  readonly fuente: FuenteTipo;
  /** Valor tal como lo dio la fuente (p. ej. «car», «carro»). */
  readonly original: string;
  readonly familia: FamiliaVehiculo | null;
  readonly confianza: number | null;
  /** true coincide con la mayoría, false discrepa, null si no hay con qué comparar. */
  readonly coincide: boolean | null;
}

export interface ComparacionTipos {
  readonly lecturas: readonly LecturaTipo[];
  /** Familia en la que coinciden la mayoría de las fuentes (empate: gana la del análisis o NeuroCNT). */
  readonly consenso: FamiliaVehiculo | null;
  readonly discrepancia: boolean;
}

const PRIORIDAD: Readonly<Record<FuenteTipo, number>> = { analisis: 0, neurocnt: 1, dispositivo: 2, declarado: 3 };

/** Compara las fuentes disponibles; una sola fuente no genera ni coincidencia ni discrepancia. */
export function compararTipos(entradas: readonly { fuente: FuenteTipo; valor: string | null | undefined; confianza?: number | null }[]): ComparacionTipos {
  const presentes = entradas.filter((e): e is { fuente: FuenteTipo; valor: string; confianza?: number | null } => !!e.valor);
  const votos = new Map<FamiliaVehiculo, { n: number; prioridad: number }>();
  for (const e of presentes) {
    const f = familiaVehiculo(e.valor);
    if (!f) continue;
    const actual = votos.get(f) ?? { n: 0, prioridad: 9 };
    votos.set(f, { n: actual.n + 1, prioridad: Math.min(actual.prioridad, PRIORIDAD[e.fuente]) });
  }
  const consenso =
    [...votos.entries()].sort((a, b) => b[1].n - a[1].n || a[1].prioridad - b[1].prioridad)[0]?.[0] ?? null;
  const comparables = presentes.filter((e) => familiaVehiculo(e.valor)).length;
  const lecturas = presentes.map((e) => {
    const familia = familiaVehiculo(e.valor);
    return {
      fuente: e.fuente,
      original: e.valor,
      familia,
      confianza: e.confianza ?? null,
      coincide: comparables < 2 || !familia ? null : familia === consenso,
    };
  });
  return { lecturas, consenso, discrepancia: lecturas.some((l) => l.coincide === false) };
}

export type FuenteCaja = 'analisis' | 'dispositivo' | 'tap';

export interface ObjetivoVehiculo {
  readonly evidenciaId: string;
  readonly bbox: readonly [number, number, number, number];
  readonly fuente: FuenteCaja;
}

/** Caja cuadrada de `lado` centrada en el punto, recortada a la imagen. */
export function cajaDesdePunto(x: number, y: number, lado = 0.3): [number, number, number, number] {
  const mitad = lado / 2;
  const x0 = Math.min(Math.max(0, x - mitad), 1 - lado);
  const y0 = Math.min(Math.max(0, y - mitad), 1 - lado);
  return [x0, y0, lado, lado];
}

const esCaja = (v: unknown): v is [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && n >= 0 && n <= 1) && (v[2] as number) > 0 && (v[3] as number) > 0;

/** La foto principal (la del tap), o la de menor orden. */
export function evidenciaPrincipal(originales: readonly EvidenciaOriginal[]): EvidenciaOriginal | null {
  return originales.find((o) => o.esPrincipal) ?? [...originales].sort((a, b) => a.orden - b.orden)[0] ?? null;
}

/**
 * Dónde está el vehículo objetivo: la caja del análisis (`vehiculos_reporte.es_objetivo`), si no la que eligió el
 * dispositivo (`metadatos_captura.objetivo`), si no una zona alrededor del punto que tocó el ciudadano.
 */
export function objetivoDelExpediente(d: Pick<ExpedienteCompleto, 'vehiculos' | 'originales' | 'reporte'>): ObjetivoVehiculo | null {
  const analisis = d.vehiculos.find((v) => v.esObjetivo && esCaja(v.bbox));
  if (analisis && esCaja(analisis.bbox)) {
    const original = d.originales.find((o) => o.id === analisis.evidenciaId);
    if (original) return { evidenciaId: original.id, bbox: analisis.bbox, fuente: 'analisis' };
  }
  const principal = evidenciaPrincipal(d.originales);
  if (!principal) return null;
  const dispositivo = d.reporte.metadatos?.objetivo?.bbox;
  if (esCaja(dispositivo)) return { evidenciaId: principal.id, bbox: dispositivo, fuente: 'dispositivo' };
  const { tapX, tapY } = d.reporte;
  if (typeof tapX === 'number' && typeof tapY === 'number') return { evidenciaId: principal.id, bbox: cajaDesdePunto(tapX, tapY), fuente: 'tap' };
  return null;
}

export interface RecorteLupa {
  /** Relación ancho/alto del marco de la lupa (en píxeles de la imagen). */
  readonly aspecto: number;
  /** Posición y tamaño de la imagen dentro del marco, en % del marco. */
  readonly imagen: { readonly izquierda: number; readonly arriba: number; readonly ancho: number };
  /** Caja del objetivo dentro del marco, en % del marco. */
  readonly marco: { readonly izquierda: number; readonly arriba: number; readonly ancho: number; readonly alto: number };
  /** Punto del ciudadano dentro del marco, en %, si cae dentro. */
  readonly punto: { readonly x: number; readonly y: number } | null;
}

/**
 * Recorte ampliado alrededor de la caja: se añade un `margen` relativo a cada lado, se ajusta a la imagen y se expresa
 * como posiciones CSS en %. La imagen se muestra entera escalada (sin recodificar ni alterar la evidencia).
 */
export function recorteLupa(
  bbox: readonly [number, number, number, number],
  anchoPx: number,
  altoPx: number,
  punto: { x: number; y: number } | null = null,
  margen = 0.35,
): RecorteLupa | null {
  if (!(anchoPx > 0 && altoPx > 0)) return null;
  const [x, y, w, h] = bbox;
  const mx = w * margen;
  const my = h * margen;
  const x0 = Math.max(0, x - mx);
  const y0 = Math.max(0, y - my);
  const x1 = Math.min(1, x + w + mx);
  const y1 = Math.min(1, y + h + my);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return null;
  const pct = (v: number) => Math.round(v * 10000) / 100;
  const dentro = punto && punto.x >= x0 && punto.x <= x1 && punto.y >= y0 && punto.y <= y1;
  return {
    aspecto: (rw * anchoPx) / (rh * altoPx),
    imagen: { izquierda: pct(-x0 / rw), arriba: pct(-y0 / rh), ancho: pct(1 / rw) },
    marco: { izquierda: pct((x - x0) / rw), arriba: pct((y - y0) / rh), ancho: pct(w / rw), alto: pct(h / rh) },
    punto: dentro && punto ? { x: pct((punto.x - x0) / rw), y: pct((punto.y - y0) / rh) } : null,
  };
}

const CLAVE_HECHO: Readonly<Record<string, string>> = {
  'vehiculo.tipo': 'Tipo de vehículo',
  'vehiculo.posicion': 'Posición del vehículo',
  'conductor.casco': 'Casco del conductor',
  'calzada.bloqueada': 'Calzada bloqueada',
  'personas.cantidad': 'Personas a bordo',
};

const VALOR_HECHO: Readonly<Record<string, string>> = {
  motocicleta: 'motocicleta',
  automovil: 'automóvil',
  camion: 'camión',
  bus: 'bus',
  bicicleta: 'bicicleta',
  otro: 'otro',
  calzada: 'en la calzada',
  anden: 'sobre el andén',
  cicloruta: 'en la cicloruta',
  zona_prohibida: 'en zona prohibida',
  presente: 'presente',
  ausente: 'ausente',
};

/** «Posición del vehículo: sobre el andén (0,91)»; indeterminado se dice como tal. */
export function describirHecho(h: Pick<HechoVisual, 'clave' | 'valor' | 'indeterminado'>): { readonly nombre: string; readonly valor: string } {
  const nombre = CLAVE_HECHO[h.clave] ?? h.clave;
  if (h.indeterminado || h.valor === null) return { nombre, valor: 'indeterminado' };
  if (typeof h.valor === 'boolean') return { nombre, valor: h.valor ? 'sí' : 'no' };
  return { nombre, valor: typeof h.valor === 'string' ? (VALOR_HECHO[h.valor] ?? h.valor) : String(h.valor) };
}

/** El hecho de NeuroCNT con esa clave (el de mayor confianza). */
export function hechoPorClave(hechos: readonly HechoVisual[], clave: string): HechoVisual | null {
  return [...hechos].filter((h) => h.clave === clave).sort((a, b) => b.confianza - a.confianza)[0] ?? null;
}

/**
 * Estado real de la lectura de placa (CA §2.1–2.5). «Placa ilegible» no es un estado del flujo:
 * un dato legacy marcado ilegible se presenta como lectura no disponible.
 */
export type EstadoLecturaPlaca =
  | 'obtenida'
  | 'no-intentada'
  | 'en-curso'
  | 'sin-resultado'
  | 'no-disponible'
  | 'consulta-fallida';

/** Textos literales del CA para los estados sin lectura utilizable (lenguaje no técnico). */
export const MENSAJE_PLACA: Readonly<Record<Exclude<EstadoLecturaPlaca, 'obtenida'>, string>> = {
  'no-intentada': 'La placa todavía no se ha leído',
  'en-curso': 'La placa todavía no se ha leído',
  'sin-resultado': 'No se pudo leer la placa',
  'no-disponible': 'Lectura de placa no disponible',
  'consulta-fallida': 'No pudimos consultar la lectura de placa en este momento',
};

export interface LecturaPlacaVista {
  readonly estado: EstadoLecturaPlaca;
  /** Placa en mayúsculas solo cuando la lectura es utilizable. */
  readonly texto: string;
  readonly confianza: number | null;
  /** Mensaje en lenguaje no técnico cuando la lectura no es utilizable. */
  readonly mensaje: string;
}

/**
 * Estado real de la placa del vehículo objetivo. El fallo de consulta (`consultaFallida`)
 * se distingue de la ausencia real; una lectura utilizable siempre gana y nunca se presenta
 * como «sin lectura»; sin intento terminado se dice «todavía no se ha leído».
 */
export function presentarLecturaPlaca(
  vehiculo: Pick<VehiculoExpediente, 'placa' | 'placaLegible' | 'placaConfianza' | 'intentoEstado'> | null | undefined,
  consultaFallida: boolean,
): LecturaPlacaVista {
  if (consultaFallida) {
    return { estado: 'consulta-fallida', texto: '', confianza: null, mensaje: MENSAJE_PLACA['consulta-fallida'] };
  }
  if (vehiculo && !vehiculo.placaLegible) {
    return { estado: 'no-disponible', texto: '', confianza: null, mensaje: MENSAJE_PLACA['no-disponible'] };
  }
  const placa = vehiculo?.placa?.trim();
  if (placa) {
    return { estado: 'obtenida', texto: placa.toUpperCase(), confianza: vehiculo?.placaConfianza ?? null, mensaje: '' };
  }
  if (vehiculo?.intentoEstado === 'sin_resultado' || vehiculo?.intentoEstado === 'obtenida') {
    // Sin placa guardada, un intento terminado (o incoherente) es «intentada sin resultado».
    return { estado: 'sin-resultado', texto: '', confianza: null, mensaje: MENSAJE_PLACA['sin-resultado'] };
  }
  return { estado: 'no-intentada', texto: '', confianza: null, mensaje: MENSAJE_PLACA['no-intentada'] };
}
