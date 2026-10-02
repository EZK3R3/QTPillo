import type { FilaTerritorio, MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { ResumenTerritorialV1 } from '@contratos/generated/ts/resumen_territorial.v1';

import { validarContraEsquema } from '../../../../compartido/contratos/validador-esquema';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import {
  CLAVE_SIN_CLASIFICAR,
  ESTADOS_FILTRO_TERRITORIAL,
  ETIQUETA_DIA,
  ETIQUETA_VEHICULO,
  ErrorFormaTerritorial,
  TIPOS_VEHICULO_FILTRO,
  nombreTerritorio,
  origenesCanonicos,
  textoMediana,
  type NombresTerritorio,
} from './mapa-territorial.logica';

/**
 * Lectura estratégica del alcance visible del mapa territorial (`/backoffice/mapa`, DA-97): tarjetas con la cifra que
 * importa a una Secretaría de Movilidad, por qué importa y, cuando aplica, un top corto cuyos territorios se pueden
 * seleccionar en el mapa. Unas salen del agregado por territorio (`mapa_territorial.v1`: focos emergentes, zonas que
 * mejoran, concentración 80/20, infracción predominante, zonas sin reportes y dónde revisar calidad) y otras del resumen
 * del alcance (`resumen_territorial.v1`: infracciones, cuándo ocurren, gestión y vehículos). Sin datos, cada tarjeta dice
 * por qué en lugar de mostrar ceros. Aquí también se verifica el resumen (JSON Schema y coherencia: fallo cerrado).
 */

// ── Verificación del resumen ───────────────────────────────────────────────────────────

/** Los nueve estados del enum sin `purgado`, en su orden, y los ocho tipos de vehículo con `no_declarado` al final. */
export const ESTADOS_RESUMEN: readonly string[] = ESTADOS_FILTRO_TERRITORIAL;
export const VEHICULOS_RESUMEN: readonly string[] = [...TIPOS_VEHICULO_FILTRO, 'no_declarado'];
/** 7 días ISO (lunes a domingo) × 24 horas de Bogotá. */
export const CELDAS_DIA_HORA = 168;

const suma = (filas: readonly { readonly n: number }[]): number => filas.reduce((total, f) => total + f.n, 0);

/**
 * Coherencia que el esquema no expresa: orígenes canónicos; códigos sin repetir que suman `n` y `n_anterior`; nueve
 * estados y ocho tipos de vehículo en su orden que suman `n`; las 168 celdas día × hora en orden que suman `n`; y una
 * decisión con aprobados + rechazados ≤ decididos ≤ n, mediana y p90 nulas solo sin decididos y mediana ≤ p90.
 */
export function resumenCoherente(r: ResumenTerritorialV1): boolean {
  const canonicos = origenesCanonicos(r.meta.origenes);
  if (canonicos.length !== r.meta.origenes.length || canonicos.some((o, i) => o !== r.meta.origenes[i])) return false;
  const codigos = new Set(r.por_codigo.map((f) => f.codigo));
  if (codigos.size !== r.por_codigo.length || suma(r.por_codigo) !== r.n || r.por_codigo.reduce((t, f) => t + f.n_anterior, 0) !== r.n_anterior) return false;
  if (r.por_estado.length !== ESTADOS_RESUMEN.length || r.por_estado.some((f, i) => f.estado !== ESTADOS_RESUMEN[i]) || suma(r.por_estado) !== r.n) return false;
  if (r.por_tipo_vehiculo.length !== VEHICULOS_RESUMEN.length || r.por_tipo_vehiculo.some((f, i) => f.tipo !== VEHICULOS_RESUMEN[i]) || suma(r.por_tipo_vehiculo) !== r.n) {
    return false;
  }
  const rejilla = r.por_dia_hora;
  if (rejilla.length !== CELDAS_DIA_HORA || rejilla.some((c, i) => c.dia !== Math.floor(i / 24) + 1 || c.hora !== i % 24) || suma(rejilla) !== r.n) return false;
  const d = r.decision;
  if (d.aprobados + d.rechazados > d.decididos || d.decididos > r.n) return false;
  if ((d.decididos === 0) !== (d.mediana_horas === null) || (d.decididos === 0) !== (d.p90_horas === null)) return false;
  return d.mediana_horas === null || d.p90_horas === null || d.mediana_horas <= d.p90_horas;
}

/** Resumen verificado contra `resumen_territorial.v1` y su coherencia; si no, `ErrorFormaTerritorial` (`MAPT-FORMA`). */
export async function verificarResumen(json: unknown): Promise<ResumenTerritorialV1> {
  const resultado = await validarContraEsquema('resumen_territorial.v1', json);
  if (!resultado.valido || !resumenCoherente(json as ResumenTerritorialV1)) throw new ErrorFormaTerritorial('resumen_territorial.v1');
  return json as ResumenTerritorialV1;
}

/**
 * El resumen y el agregado responden a la misma consulta (ciudad, nivel, padre, periodo, orígenes y filtros): solo
 * entonces las tarjetas del resumen acompañan al mapa; mientras uno de los dos se actualiza, esperan.
 */
export function mismoCorteResumen(resumen: ResumenTerritorialV1['meta'], mapa: MapaTerritorialV1['meta']): boolean {
  return (
    resumen.ciudad_id === mapa.ciudad_id &&
    resumen.nivel === mapa.nivel &&
    resumen.padre_id === mapa.padre_id &&
    resumen.desde === mapa.desde &&
    resumen.hasta === mapa.hasta &&
    JSON.stringify(resumen.origenes) === JSON.stringify(mapa.origenes) &&
    JSON.stringify(resumen.filtros) === JSON.stringify(mapa.filtros)
  );
}

// ── Modelo de las tarjetas ─────────────────────────────────────────────────────────────

export type IdTarjeta =
  | 'focos'
  | 'mejoran'
  | 'concentracion'
  | 'infracciones'
  | 'cuando'
  | 'gestion'
  | 'predominante'
  | 'vehiculos'
  | 'sin-reportes'
  | 'calidad';

/** De qué respuesta sale la tarjeta: el agregado por territorio o el resumen del alcance. */
export type FuenteTarjeta = 'agregado' | 'resumen';

export interface ItemTop {
  /** Id del territorio o clave del código o del vehículo. */
  readonly clave: string;
  readonly etiqueta: string;
  readonly valor: string;
  readonly detalle: string | null;
  /** «Nuevo» (sin reportes en el periodo anterior) o «Sube»: siempre con texto, nunca solo color. */
  readonly insignia: string | null;
  /** Un territorio del alcance visible: pulsarlo lo selecciona en el mapa. */
  readonly territorio: boolean;
  /** Largo de la barra (0..1 del mayor del grupo); `null` sin barra. */
  readonly barra: number | null;
}

export interface GrupoTop {
  readonly titulo: string | null;
  readonly items: readonly ItemTop[];
  /** «y 4 más» cuando el top se corta. */
  readonly resto: string | null;
  /** Por qué el grupo está vacío (dentro de una tarjeta con datos). */
  readonly vacio: string | null;
}

export interface DatoTarjeta {
  readonly etiqueta: string;
  readonly valor: string;
  readonly detalle: string | null;
}

export interface BarraHora {
  readonly hora: number;
  /** «18 h». */
  readonly etiqueta: string;
  readonly n: number;
  /** 0..1 respecto a la hora con más reportes. */
  readonly proporcion: number;
  readonly pico: boolean;
}

export interface TarjetaEstrategica {
  readonly id: IdTarjeta;
  readonly fuente: FuenteTarjeta;
  readonly titulo: string;
  /** Cifra principal; `null` cuando no hay datos (entonces `vacio` dice por qué). */
  readonly cifra: string | null;
  readonly cifraDetalle: string | null;
  readonly porQue: string;
  readonly vacio: string | null;
  readonly grupos: readonly GrupoTop[];
  readonly datos: readonly DatoTarjeta[];
  readonly horas: readonly BarraHora[] | null;
  /** Aclaración del criterio (p. ej. «Solo territorios con 5 o más reportes»). */
  readonly nota: string | null;
}

export interface CodigoConDescripcion {
  readonly codigo: string;
  readonly descripcion: string;
}

// ── Formatos ───────────────────────────────────────────────────────────────────────────

const entero = (n: number): string => formatearNumero(n, 0);
/** «24 %», «3,5 %» (una cifra decimal por debajo del 10 %). */
export function porcentaje(proporcion: number): string {
  const valor = proporcion * 100;
  return `${formatearNumero(valor, valor > 0 && valor < 10 ? 1 : 0)} %`;
}
const reportes = (n: number): string => `${entero(n)} ${n === 1 ? 'reporte' : 'reportes'}`;
const territorios = (n: number): string => `${entero(n)} ${n === 1 ? 'territorio' : 'territorios'}`;

/** «C.02 · Estacionar en sitio prohibido» con la descripción del catálogo; «Sin clasificar» para esa clave. */
export function etiquetaCodigo(codigo: string, catalogo: readonly CodigoConDescripcion[]): string {
  if (codigo === CLAVE_SIN_CLASIFICAR) return 'Sin clasificar';
  const descripcion = catalogo.find((c) => c.codigo === codigo)?.descripcion;
  return descripcion ? `${codigo} · ${descripcion}` : codigo;
}

/** «+3 vs periodo anterior», «−2 vs periodo anterior», «igual que el periodo anterior» o «nuevo en este periodo». */
export function textoCambio(n: number, anterior: number): string {
  if (anterior === 0 && n > 0) return 'nuevo en este periodo';
  const delta = n - anterior;
  if (delta === 0) return 'igual que el periodo anterior';
  return `${delta > 0 ? '+' : '−'}${entero(Math.abs(delta))} vs periodo anterior`;
}

const resto = (total: number, mostrados: number): string | null => (total > mostrados ? `y ${entero(total - mostrados)} más` : null);

function tarjeta(base: Pick<TarjetaEstrategica, 'id' | 'fuente' | 'titulo' | 'porQue'> & Partial<TarjetaEstrategica>): TarjetaEstrategica {
  return { cifra: null, cifraDetalle: null, vacio: null, grupos: [], datos: [], horas: null, nota: null, ...base };
}

function grupo(items: readonly ItemTop[], extra: Partial<GrupoTop> = {}): GrupoTop {
  return { titulo: null, resto: null, vacio: null, items, ...extra };
}

// ── Tarjetas del agregado por territorio ───────────────────────────────────────────────

/** Cuántos territorios lleva cada top. */
export const LIMITE_TOP = 5;
/** Reportes mínimos de un territorio para comparar sus tasas (mínimo estadístico: con menos, un caso mueve mucho la tasa). */
export const MINIMO_REPORTES_TASAS = 5;

interface Cambio {
  readonly id: string;
  readonly nombre: string;
  readonly n: number;
  readonly anterior: number;
  readonly delta: number;
}

/** Territorios con la cifra actual y la anterior publicadas, con su diferencia absoluta. */
export function cambiosTerritorio(mapa: MapaTerritorialV1, nombres: NombresTerritorio): Cambio[] {
  return mapa.territorios.flatMap((t) =>
    t.suprimido || t.suprimido_anterior || t.n === null || t.n_anterior === null
      ? []
      : [{ id: t.id, nombre: nombreTerritorio(t.id, nombres), n: t.n, anterior: t.n_anterior, delta: t.n - t.n_anterior }],
  );
}

function itemsCambio(cambios: readonly Cambio[]): ItemTop[] {
  const top = cambios.slice(0, LIMITE_TOP);
  const mayor = Math.max(1, ...top.map((c) => Math.abs(c.delta)));
  return top.map((c) => ({
    clave: c.id,
    etiqueta: c.nombre,
    valor: `${c.delta > 0 ? '+' : '−'}${entero(Math.abs(c.delta))}`,
    detalle: `${entero(c.anterior)} → ${entero(c.n)} reportes`,
    insignia: c.anterior === 0 ? 'Nuevo' : null,
    territorio: true,
    barra: Math.abs(c.delta) / mayor,
  }));
}

/** 1. Focos emergentes: los territorios con más reportes nuevos frente al periodo anterior. */
export function tarjetaFocos(mapa: MapaTerritorialV1, nombres: NombresTerritorio): TarjetaEstrategica {
  const suben = cambiosTerritorio(mapa, nombres)
    .filter((c) => c.delta > 0)
    .sort((a, b) => b.delta - a.delta || b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'));
  const base = {
    id: 'focos',
    fuente: 'agregado',
    titulo: 'Focos emergentes',
    porQue: 'Dónde crece la demanda ciudadana: candidatos a un operativo o a revisar la señalización antes de que el problema se vuelva crónico.',
  } as const;
  if (!suben.length) return tarjeta({ ...base, vacio: 'Ningún territorio tiene más reportes que en el periodo anterior.' });
  const nuevos = suben.filter((c) => c.anterior === 0).length;
  return tarjeta({
    ...base,
    cifra: entero(suben.length),
    cifraDetalle: `${suben.length === 1 ? 'territorio sube' : 'territorios suben'} frente al periodo anterior${nuevos ? ` (${entero(nuevos)} sin reportes antes)` : ''}`,
    grupos: [grupo(itemsCambio(suben), { resto: resto(suben.length, LIMITE_TOP) })],
  });
}

/** 2. Zonas que mejoran: las mayores reducciones absolutas. */
export function tarjetaMejoran(mapa: MapaTerritorialV1, nombres: NombresTerritorio): TarjetaEstrategica {
  const bajan = cambiosTerritorio(mapa, nombres)
    .filter((c) => c.delta < 0)
    .sort((a, b) => a.delta - b.delta || b.anterior - a.anterior || a.nombre.localeCompare(b.nombre, 'es'));
  const base = {
    id: 'mejoran',
    fuente: 'agregado',
    titulo: 'Zonas que mejoran',
    porQue: 'Donde bajan los reportes conviene entender qué funcionó (un operativo, una obra, una campaña) para replicarlo en otros territorios.',
  } as const;
  if (!bajan.length) return tarjeta({ ...base, vacio: 'Ningún territorio tiene menos reportes que en el periodo anterior.' });
  return tarjeta({
    ...base,
    cifra: entero(bajan.length),
    cifraDetalle: `${bajan.length === 1 ? 'territorio baja' : 'territorios bajan'} frente al periodo anterior`,
    grupos: [grupo(itemsCambio(bajan), { resto: resto(bajan.length, LIMITE_TOP) })],
  });
}

const publicadas = (mapa: MapaTerritorialV1): (FilaTerritorio & { n: number })[] =>
  mapa.territorios.filter((t): t is FilaTerritorio & { n: number } => !t.suprimido && t.n !== null);

/** Proporción de los reportes que se busca cubrir con la menor cantidad de territorios. */
export const UMBRAL_CONCENTRACION = 0.8;

/** 3. Concentración 80/20: cuántos territorios reúnen el 80 % de los reportes. */
export function tarjetaConcentracion(mapa: MapaTerritorialV1, nombres: NombresTerritorio): TarjetaEstrategica {
  const conReportes = publicadas(mapa)
    .filter((t) => t.n > 0)
    .map((t) => ({ id: t.id, n: t.n, nombre: nombreTerritorio(t.id, nombres) }))
    .sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'));
  const total = conReportes.reduce((s, t) => s + t.n, 0);
  const base = {
    id: 'concentracion',
    fuente: 'agregado',
    titulo: 'Concentración de los reportes',
    porQue: 'Si pocos territorios reúnen casi todo, focalizar allí los controles y la pedagogía rinde más que repartirlos de forma pareja.',
  } as const;
  if (total === 0) return tarjeta({ ...base, vacio: 'No hay reportes en el alcance con estos filtros: no hay concentración que medir.' });
  let acumulado = 0;
  let cuantos = 0;
  while (acumulado < UMBRAL_CONCENTRACION * total) acumulado += conReportes[cuantos++]!.n;
  const de = mapa.territorios.length;
  const top = conReportes.slice(0, Math.min(cuantos, LIMITE_TOP));
  return tarjeta({
    ...base,
    cifra: `${entero(cuantos)} de ${entero(de)}`,
    cifraDetalle: `${cuantos === 1 ? 'territorio' : 'territorios'} (${porcentaje(cuantos / de)}) ${cuantos === 1 ? 'reúne' : 'reúnen'} el ${porcentaje(UMBRAL_CONCENTRACION)} de los ${reportes(total)}`,
    grupos: [
      grupo(
        top.map((t) => ({ clave: t.id, etiqueta: t.nombre, valor: entero(t.n), detalle: `${porcentaje(t.n / total)} del total`, insignia: null, territorio: true, barra: t.n / top[0]!.n })),
        { resto: resto(cuantos, top.length) },
      ),
    ],
  });
}

/** 7. Infracción predominante por territorio (`codigo_principal`): en cuántos territorios predomina cada código. */
export function tarjetaPredominante(mapa: MapaTerritorialV1, catalogo: readonly CodigoConDescripcion[]): TarjetaEstrategica {
  const cuentas = new Map<string, number>();
  for (const t of publicadas(mapa)) if (t.n > 0 && t.codigo_principal) cuentas.set(t.codigo_principal, (cuentas.get(t.codigo_principal) ?? 0) + 1);
  const orden = [...cuentas].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const base = {
    id: 'predominante',
    fuente: 'agregado',
    titulo: 'Infracción que predomina en cada territorio',
    porQue: 'Revela la vocación de cada zona (estacionamiento, pico y placa, casco…) para diseñar intervenciones distintas por territorio.',
  } as const;
  if (!orden.length) return tarjeta({ ...base, vacio: 'Ningún territorio tiene reportes clasificados con estos filtros.' });
  const conCodigo = orden.reduce((s, [, n]) => s + n, 0);
  const [primero, veces] = orden[0]!;
  return tarjeta({
    ...base,
    cifra: primero,
    cifraDetalle: `predomina en ${entero(veces)} de ${territorios(conCodigo)} con reportes clasificados`,
    grupos: [
      grupo(
        orden.map(([codigo, n]) => ({ clave: codigo, etiqueta: etiquetaCodigo(codigo, catalogo), valor: territorios(n), detalle: null, insignia: null, territorio: false, barra: n / veces })),
      ),
    ],
  });
}

/** Área de un territorio por su id (de las propiedades del GeoJSON). */
export type AreasTerritorio = ReadonlyMap<string, number>;

/** 9. Zonas sin reportes: cuántas, qué parte del área y las más grandes, como oportunidad de difusión ciudadana. */
export function tarjetaSinReportes(mapa: MapaTerritorialV1, nombres: NombresTerritorio, areas: AreasTerritorio): TarjetaEstrategica {
  const ceros = publicadas(mapa).filter((t) => t.n === 0);
  const base = {
    id: 'sin-reportes',
    fuente: 'agregado',
    titulo: 'Zonas sin reportes',
    porQue: 'Sin reportes no significa sin infracciones: son oportunidades de difusión ciudadana para ampliar la cobertura del piloto.',
  } as const;
  if (!ceros.length) return tarjeta({ ...base, vacio: 'Todos los territorios del alcance tienen reportes en el periodo.' });
  const areaDe = (id: string) => areas.get(id) ?? 0;
  const areaTotal = mapa.territorios.reduce((s, t) => s + areaDe(t.id), 0);
  const areaCeros = ceros.reduce((s, t) => s + areaDe(t.id), 0);
  const grandes = ceros
    .map((t) => ({ id: t.id, area: areaDe(t.id), nombre: nombreTerritorio(t.id, nombres) }))
    .sort((a, b) => b.area - a.area || a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, LIMITE_TOP);
  const mayor = Math.max(...grandes.map((g) => g.area));
  return tarjeta({
    ...base,
    cifra: `${entero(ceros.length)} de ${entero(mapa.territorios.length)}`,
    cifraDetalle: areaTotal > 0 ? `territorios sin reportes: ${porcentaje(areaCeros / areaTotal)} del área del alcance` : 'territorios sin reportes en el periodo',
    grupos: [
      grupo(
        grandes.map((g) => ({
          clave: g.id,
          etiqueta: g.nombre,
          valor: `${formatearNumero(g.area, g.area < 10 ? 2 : 1)} km²`,
          detalle: null,
          insignia: null,
          territorio: true,
          barra: mayor > 0 ? g.area / mayor : null,
        })),
        { titulo: 'Las más grandes', resto: resto(ceros.length, grandes.length) },
      ),
    ],
  });
}

/** 10. Dónde revisar calidad: mayor descarte por IA y menor aprobación entre territorios con al menos 5 reportes. */
export function tarjetaCalidad(mapa: MapaTerritorialV1, nombres: NombresTerritorio, limite = 3): TarjetaEstrategica {
  const candidatos = publicadas(mapa)
    .filter((t) => t.n >= MINIMO_REPORTES_TASAS)
    .map((t) => ({ ...t, nombre: nombreTerritorio(t.id, nombres) }));
  const base = {
    id: 'calidad',
    fuente: 'agregado',
    titulo: 'Dónde revisar la calidad',
    porQue: 'Mucho descarte o mucho rechazo apunta a fotos de mala calidad, confusiones de la ciudadanía o fallas del modelo: conviene revisarlo allí primero.',
    nota: `Solo territorios con ${entero(MINIMO_REPORTES_TASAS)} o más reportes: con menos, un solo caso mueve demasiado la tasa.`,
  } as const;
  if (!candidatos.length) return tarjeta({ ...base, vacio: `Ningún territorio tiene ${entero(MINIMO_REPORTES_TASAS)} o más reportes con estos filtros.` });
  const descarte = candidatos
    .filter((t) => t.tasa_descarte !== null && t.tasa_descarte > 0)
    .sort((a, b) => b.tasa_descarte! - a.tasa_descarte! || b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, limite);
  const aprobacion = candidatos
    .filter((t) => t.tasa_aprobacion !== null)
    .sort((a, b) => a.tasa_aprobacion! - b.tasa_aprobacion! || b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, limite);
  const item = (t: (typeof candidatos)[number], tasa: number, que: string): ItemTop => ({
    clave: t.id,
    etiqueta: t.nombre,
    valor: porcentaje(tasa),
    detalle: `${que} · ${reportes(t.n)}`,
    insignia: null,
    territorio: true,
    barra: null,
  });
  return tarjeta({
    ...base,
    cifra: entero(candidatos.length),
    cifraDetalle: `${candidatos.length === 1 ? 'territorio tiene' : 'territorios tienen'} datos suficientes para comparar sus tasas`,
    grupos: [
      grupo(
        descarte.map((t) => item(t, t.tasa_descarte!, 'descartados')),
        { titulo: 'Más descarte por IA', vacio: 'Ninguno tiene reportes descartados.' },
      ),
      grupo(
        aprobacion.map((t) => item(t, t.tasa_aprobacion!, 'aprobados')),
        { titulo: 'Menor aprobación', vacio: 'Ninguno tiene reportes aprobados o rechazados todavía.' },
      ),
    ],
  });
}

// ── Tarjetas del resumen del alcance ───────────────────────────────────────────────────

/** 4. Infracciones más reportadas del alcance, con su peso y su cambio frente al periodo anterior. */
export function tarjetaInfracciones(resumen: ResumenTerritorialV1, catalogo: readonly CodigoConDescripcion[]): TarjetaEstrategica {
  const filas = resumen.por_codigo.filter((f) => f.n > 0);
  const base = {
    id: 'infracciones',
    fuente: 'resumen',
    titulo: 'Infracciones más reportadas',
    porQue: 'Qué conducta concentra la demanda: orienta las campañas pedagógicas y el tipo de control en vía.',
  } as const;
  if (resumen.n === 0 || !filas.length) return tarjeta({ ...base, vacio: 'No hay reportes en el alcance con estos filtros.' });
  const top = filas.slice(0, LIMITE_TOP);
  const primero = top[0]!;
  const suben = filas.filter((f) => f.n > f.n_anterior).length;
  return tarjeta({
    ...base,
    cifra: primero.codigo === CLAVE_SIN_CLASIFICAR ? 'Sin clasificar' : primero.codigo,
    cifraDetalle: `${porcentaje(primero.n / resumen.n)} de los ${reportes(resumen.n)}${suben ? ` · ${entero(suben)} ${suben === 1 ? 'código sube' : 'códigos suben'}` : ''}`,
    grupos: [
      grupo(
        top.map((f) => ({
          clave: f.codigo,
          etiqueta: etiquetaCodigo(f.codigo, catalogo),
          valor: porcentaje(f.n / resumen.n),
          detalle: `${reportes(f.n)} · ${textoCambio(f.n, f.n_anterior)}`,
          insignia: f.n > f.n_anterior ? 'Sube' : null,
          territorio: false,
          barra: f.n / primero.n,
        })),
        { resto: resto(filas.length, top.length) },
      ),
    ],
  });
}

/** Franjas de seis horas para el reparto del día. */
export const FRANJAS_DIA: readonly { readonly etiqueta: string; readonly desde: number; readonly hasta: number }[] = [
  { etiqueta: 'Madrugada (0–6 h)', desde: 0, hasta: 6 },
  { etiqueta: 'Mañana (6–12 h)', desde: 6, hasta: 12 },
  { etiqueta: 'Tarde (12–18 h)', desde: 12, hasta: 18 },
  { etiqueta: 'Noche (18–24 h)', desde: 18, hasta: 24 },
];

const indiceMayor = (valores: readonly number[]): number => valores.reduce((mejor, v, i) => (v > valores[mejor]! ? i : mejor), 0);

/** 5. Cuándo ocurren: hora y día pico, reparto por franjas y entre semana frente a fin de semana. */
export function tarjetaCuando(resumen: ResumenTerritorialV1): TarjetaEstrategica {
  const base = {
    id: 'cuando',
    fuente: 'resumen',
    titulo: 'Cuándo llegan los reportes',
    porQue: 'La hora y el día con más reportes indican cuándo programar operativos en vía y los turnos de validación.',
    nota: 'Hora de recepción en Bogotá.',
  } as const;
  if (resumen.n === 0) return tarjeta({ ...base, vacio: 'No hay reportes en el alcance con estos filtros.' });
  const horas = Array.from({ length: 24 }, (_, h) => resumen.por_dia_hora.filter((c) => c.hora === h).reduce((s, c) => s + c.n, 0));
  const dias = Array.from({ length: 7 }, (_, d) => resumen.por_dia_hora.filter((c) => c.dia === d + 1).reduce((s, c) => s + c.n, 0));
  const pico = indiceMayor(horas);
  const diaPico = indiceMayor(dias);
  const franjas = FRANJAS_DIA.map((f) => ({ ...f, n: horas.slice(f.desde, f.hasta).reduce((s, n) => s + n, 0) }));
  const franja = franjas[indiceMayor(franjas.map((f) => f.n))]!;
  const entreSemana = dias.slice(0, 5).reduce((s, n) => s + n, 0);
  const finDeSemana = resumen.n - entreSemana;
  const maximo = horas[pico]!;
  return tarjeta({
    ...base,
    cifra: `${pico}–${pico + 1} h`,
    cifraDetalle: `hora con más reportes: ${reportes(maximo)} (${porcentaje(maximo / resumen.n)})`,
    datos: [
      { etiqueta: 'Día con más reportes', valor: ETIQUETA_DIA[diaPico]!, detalle: `${reportes(dias[diaPico]!)} (${porcentaje(dias[diaPico]! / resumen.n)})` },
      { etiqueta: 'Franja con más reportes', valor: franja.etiqueta, detalle: porcentaje(franja.n / resumen.n) },
      { etiqueta: 'Entre semana', valor: porcentaje(entreSemana / resumen.n), detalle: `${reportes(entreSemana)}, de lunes a viernes` },
      { etiqueta: 'Fin de semana', valor: porcentaje(finDeSemana / resumen.n), detalle: `${reportes(finDeSemana)}, sábado y domingo` },
    ],
    horas: horas.map((n, hora) => ({ hora, etiqueta: `${hora} h`, n, proporcion: maximo > 0 ? n / maximo : 0, pico: hora === pico })),
  });
}

/** Estados que todavía esperan una decisión o una acción del equipo. */
export const ESTADOS_POR_DECIDIR: readonly string[] = ['recibido', 'en_analisis', 'error_analisis', 'en_revision', 'devuelto'];

/** 6. Gestión: carga por decidir, tasa de aprobación, descarte por IA y tiempos hasta la decisión. */
export function tarjetaGestion(resumen: ResumenTerritorialV1): TarjetaEstrategica {
  const base = {
    id: 'gestion',
    fuente: 'resumen',
    titulo: 'Gestión de los reportes',
    porQue: 'La carga pendiente y el tiempo de respuesta muestran si el equipo de validación da abasto y qué tan rápido llega la decisión.',
  } as const;
  if (resumen.n === 0) return tarjeta({ ...base, vacio: 'No hay reportes en el alcance con estos filtros.' });
  const enEstado = (estado: string) => resumen.por_estado.find((f) => f.estado === estado)?.n ?? 0;
  const porDecidir = ESTADOS_POR_DECIDIR.reduce((s, e) => s + enEstado(e), 0);
  const { aprobados, rechazados, decididos, mediana_horas: mediana, p90_horas: p90 } = resumen.decision;
  const descartados = enEstado('descartado');
  const juzgados = aprobados + rechazados;
  return tarjeta({
    ...base,
    cifra: entero(porDecidir),
    cifraDetalle: `por decidir: ${porcentaje(porDecidir / resumen.n)} de los ${reportes(resumen.n)}`,
    datos: [
      {
        etiqueta: 'Tasa de aprobación',
        valor: juzgados > 0 ? porcentaje(aprobados / juzgados) : '—',
        detalle: juzgados > 0 ? `${entero(aprobados)} aprobados de ${entero(juzgados)} aprobados o rechazados` : 'Aún no hay reportes aprobados ni rechazados',
      },
      { etiqueta: 'Descarte por IA', valor: porcentaje(descartados / resumen.n), detalle: `${reportes(descartados)} descartados por el análisis` },
      {
        etiqueta: 'Mediana hasta la decisión',
        valor: textoMediana(mediana) ?? '—',
        detalle: decididos > 0 ? `sobre ${reportes(decididos)} con decisión final` : 'Aún no hay reportes con decisión final',
      },
      { etiqueta: '9 de cada 10 se deciden antes de', valor: textoMediana(p90) ?? '—', detalle: decididos > 0 ? 'percentil 90 del tiempo hasta la decisión' : null },
    ],
  });
}

/** 8. Vehículos: el tipo más reportado y el reparto (lo no declarado al final). */
export function tarjetaVehiculos(resumen: ResumenTerritorialV1): TarjetaEstrategica {
  const base = {
    id: 'vehiculos',
    fuente: 'resumen',
    titulo: 'Vehículos reportados',
    porQue: 'Qué flota infringe más orienta los controles (motos, carga, servicio público) y la articulación con sus gremios.',
  } as const;
  if (resumen.n === 0) return tarjeta({ ...base, vacio: 'No hay reportes en el alcance con estos filtros.' });
  const declarados = resumen.por_tipo_vehiculo.filter((f) => f.tipo !== 'no_declarado' && f.n > 0).sort((a, b) => b.n - a.n);
  const noDeclarado = resumen.por_tipo_vehiculo.find((f) => f.tipo === 'no_declarado')!;
  const filas = [...declarados, ...(noDeclarado.n > 0 ? [noDeclarado] : [])];
  const mayor = Math.max(...filas.map((f) => f.n));
  const primero = declarados[0];
  return tarjeta({
    ...base,
    cifra: primero ? ETIQUETA_VEHICULO[primero.tipo] : 'Sin tipo declarado',
    cifraDetalle: primero ? `${porcentaje(primero.n / resumen.n)} de los reportes` : 'Ningún reporte del alcance declara el tipo de vehículo',
    grupos: [
      grupo(
        filas.map((f) => ({
          clave: f.tipo,
          etiqueta: ETIQUETA_VEHICULO[f.tipo],
          valor: porcentaje(f.n / resumen.n),
          detalle: reportes(f.n),
          insignia: null,
          territorio: false,
          barra: f.n / mayor,
        })),
      ),
    ],
  });
}

// ── Lectura completa ───────────────────────────────────────────────────────────────────

export interface EntradaLectura {
  readonly mapa: MapaTerritorialV1;
  readonly nombres: NombresTerritorio;
  readonly areas: AreasTerritorio;
  readonly catalogo: readonly CodigoConDescripcion[];
  /** El resumen del mismo corte que el mapa, o `null` mientras llega (o si falló). */
  readonly resumen: ResumenTerritorialV1 | null;
}

/** Orden de lectura: qué cambia, dónde se concentra, qué y cuándo ocurre, cómo se gestiona y dónde actuar. */
export const ORDEN_TARJETAS: readonly IdTarjeta[] = [
  'focos',
  'mejoran',
  'concentracion',
  'infracciones',
  'cuando',
  'gestion',
  'predominante',
  'vehiculos',
  'sin-reportes',
  'calidad',
];

export interface LecturaEstrategica {
  readonly tarjetas: readonly TarjetaEstrategica[];
  /** Ids de las tarjetas del resumen que esperan su respuesta (`resumen` nulo). */
  readonly pendientes: readonly IdTarjeta[];
}

const TITULOS_RESUMEN: Readonly<Record<'infracciones' | 'cuando' | 'gestion' | 'vehiculos', string>> = {
  infracciones: 'Infracciones más reportadas',
  cuando: 'Cuándo llegan los reportes',
  gestion: 'Gestión de los reportes',
  vehiculos: 'Vehículos reportados',
};

/**
 * Las diez tarjetas en `ORDEN_TARJETAS`. Las del resumen, sin él, salen como pendientes (título y sin cifra) para que
 * la pantalla muestre su carga o su error en su sitio, sin tumbar las del agregado.
 */
export function lecturaEstrategica({ mapa, nombres, areas, catalogo, resumen }: EntradaLectura): LecturaEstrategica {
  const pendiente = (id: keyof typeof TITULOS_RESUMEN): TarjetaEstrategica => tarjeta({ id, fuente: 'resumen', titulo: TITULOS_RESUMEN[id], porQue: '' });
  const porId: Readonly<Record<IdTarjeta, TarjetaEstrategica>> = {
    focos: tarjetaFocos(mapa, nombres),
    mejoran: tarjetaMejoran(mapa, nombres),
    concentracion: tarjetaConcentracion(mapa, nombres),
    infracciones: resumen ? tarjetaInfracciones(resumen, catalogo) : pendiente('infracciones'),
    cuando: resumen ? tarjetaCuando(resumen) : pendiente('cuando'),
    gestion: resumen ? tarjetaGestion(resumen) : pendiente('gestion'),
    predominante: tarjetaPredominante(mapa, catalogo),
    vehiculos: resumen ? tarjetaVehiculos(resumen) : pendiente('vehiculos'),
    'sin-reportes': tarjetaSinReportes(mapa, nombres, areas),
    calidad: tarjetaCalidad(mapa, nombres),
  };
  return {
    tarjetas: ORDEN_TARJETAS.map((id) => porId[id]),
    pendientes: resumen ? [] : (Object.keys(TITULOS_RESUMEN) as IdTarjeta[]).sort((a, b) => ORDEN_TARJETAS.indexOf(a) - ORDEN_TARJETAS.indexOf(b)),
  };
}
