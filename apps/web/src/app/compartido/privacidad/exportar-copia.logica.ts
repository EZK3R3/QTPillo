/**
 * «Descargar una copia» del Centro de privacidad (R2.8): un JSON legible con lo que QTPillo guarda en este dispositivo.
 * Lógica pura. Nunca lleva tokens de sesión, fotos ni coordenadas: de la sesión solo sale su tipo; de la cola, el
 * identificador, la fecha y el estado de cada reporte; de lo guardado, solo los valores que el registro marca como
 * visibles (`valor_visible`).
 */
import type { FilaInventario } from './inventario.logica';
import { formatoBytes } from './inventario.logica';
import { leerDecision } from './privacidad.logica';
import type { Almacen, CategoriaAlmacenamiento } from './registro-almacenamiento';

export type TipoSesion = 'anonima' | 'con_correo' | 'ninguna';

/** Lo que la copia toma de cada reporte guardado en el dispositivo. */
export interface EntradaColaCopia {
  readonly reporte_id: string;
  readonly creado_en: string;
  readonly estado: string;
}

export interface DatosCopia {
  readonly ahora: Date;
  readonly origen: string;
  readonly filas: readonly FilaInventario[];
  /** Texto guardado por nombre exacto; solo se usa el de las filas con valor visible. */
  readonly valores: ReadonlyMap<string, string>;
  /** Reportes guardados en el dispositivo; `null` si no se pudieron leer. */
  readonly cola: readonly EntradaColaCopia[] | null;
  readonly sesion: TipoSesion;
  readonly claves: { readonly consentimiento: string; readonly privacidad: string };
}

export interface FilaCopia {
  readonly clave: string;
  readonly almacen: Almacen;
  readonly categoria: CategoriaAlmacenamiento | 'no_declarada';
  /** `null` = no guarda datos o el navegador no deja comprobarlo. */
  readonly presente: boolean | null;
  readonly resumen: string;
}

export interface CopiaDispositivo {
  readonly version: 1;
  readonly generado_en: string;
  readonly origen: string;
  readonly almacenamiento: readonly FilaCopia[];
  readonly preferencias: Readonly<Record<string, unknown>>;
  readonly privacidad: { readonly medicion: boolean; readonly decidido_en: string; readonly version_politica: string } | null;
  readonly consentimiento: { readonly version: string; readonly aceptado_en: string; readonly excluir_fotos_entrenamiento: boolean } | null;
  readonly cola: { readonly pendientes: number | null; readonly entradas: readonly { readonly id: string; readonly creado_en: string; readonly estado: string }[] };
  readonly sesion: { readonly tipo: TipoSesion };
}

/** Resumen legible del estado de una fila. */
export function resumenFila(fila: FilaInventario): string {
  const tamano = fila.bytes === null ? '' : ` (${formatoBytes(fila.bytes)})`;
  if (!fila.declarada) return `No declarado: guardado${tamano}`;
  switch (fila.estado) {
    case 'guardado':
      return fila.presentes.length > 1 ? `Guardado: ${fila.presentes.length} elementos${tamano}` : `Guardado${tamano}`;
    case 'no_guardado':
      return 'No guardado';
    case 'sin_datos':
      return 'No guarda datos: coordina las pestañas abiertas';
    default:
      return 'No se pudo comprobar en este navegador';
  }
}

/** Valor legible: JSON si lo es; si no, el texto tal cual. */
function legible(texto: string): unknown {
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    return texto;
  }
}

function consentimientoDe(texto: string | undefined): CopiaDispositivo['consentimiento'] {
  const valor = texto === undefined ? null : legible(texto);
  if (!valor || typeof valor !== 'object') return null;
  const { version, aceptado_en, excluir_fotos_entrenamiento } = valor as Record<string, unknown>;
  return typeof version === 'string' && typeof aceptado_en === 'string' ? { version, aceptado_en, excluir_fotos_entrenamiento: excluir_fotos_entrenamiento === true } : null;
}

export function construirCopia(datos: DatosCopia): CopiaDispositivo {
  const visibles = (clave: string) => datos.filas.some((f) => f.declarada && f.valorVisible && !f.patron && f.clave === clave);
  const valor = (clave: string) => (visibles(clave) ? datos.valores.get(clave) : undefined);

  const preferencias: Record<string, unknown> = {};
  for (const fila of datos.filas) {
    if (fila.categoria !== 'preferencia' || fila.estado !== 'guardado') continue;
    const texto = valor(fila.clave);
    if (texto !== undefined) preferencias[fila.clave] = legible(texto);
  }

  const decision = leerDecision(valor(datos.claves.privacidad));
  return {
    version: 1,
    generado_en: datos.ahora.toISOString(),
    origen: datos.origen,
    almacenamiento: datos.filas.map((fila) => ({
      clave: fila.clave,
      almacen: fila.almacen,
      categoria: fila.categoria ?? 'no_declarada',
      presente: fila.estado === 'guardado' ? true : fila.estado === 'no_guardado' ? false : null,
      resumen: resumenFila(fila),
    })),
    preferencias,
    privacidad: decision && { medicion: decision.medicion, decidido_en: decision.decidido_en, version_politica: decision.version_politica },
    consentimiento: consentimientoDe(valor(datos.claves.consentimiento)),
    cola: {
      pendientes: datos.cola?.length ?? null,
      entradas: (datos.cola ?? []).map((e) => ({ id: e.reporte_id, creado_en: e.creado_en, estado: e.estado })),
    },
    sesion: { tipo: datos.sesion },
  };
}

/** JSON con sangría, listo para guardar. */
export function serializarCopia(copia: CopiaDispositivo): string {
  return `${JSON.stringify(copia, null, 2)}\n`;
}

const FECHA_BOGOTA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' });

/** `copia-qtpillo-AAAA-MM-DD.json`, con la fecha de Colombia. */
export function nombreArchivoCopia(ahora: Date): string {
  return `copia-qtpillo-${FECHA_BOGOTA.format(ahora)}.json`;
}
