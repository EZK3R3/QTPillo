import type { InfraccionAdmin, LiteralAdmin } from '../servicios/admin.service';

/**
 * Lógica pura del borrador del corpus CNT (lote 75). La pantalla nunca escribe fila por fila:
 * acumula borradores locales, calcula el diff y publica todo con una sola llamada a
 * `publicar_corpus_cnt`, que es atómica. Aquí no hay red ni estado de Angular.
 */

/** Los cinco campos gobernados en su forma de pantalla (camelCase); la identidad y los metadatos no se editan. */
export interface BorradorCorpus {
  readonly descripcion: string;
  readonly fuenteNormativa: string;
  readonly vigente: boolean;
  readonly verificado: boolean;
  readonly aplica: boolean;
}

/**
 * Bloque `esperado`/`nuevo` con las claves EXACTAS del contrato de `publicar_corpus_cnt`:
 * `descripcion`, `fuente_normativa`, `vigente`, `verificado` y `aplica`. La pantalla trabaja en
 * camelCase (`BorradorCorpus`) y esta frontera traduce a snake_case; la RPC rechaza cualquier
 * otra clave.
 */
export interface BloqueCorpusSql {
  readonly descripcion: string;
  readonly fuente_normativa: string;
  readonly vigente: boolean;
  readonly verificado: boolean;
  readonly aplica: boolean;
}

export interface CambioInfraccion {
  readonly op: 'actualizar';
  readonly objeto: 'infraccion';
  readonly codigo: string;
  readonly esperado: BloqueCorpusSql;
  readonly nuevo: BloqueCorpusSql;
}

export interface CambioLiteral {
  readonly op: 'actualizar';
  readonly objeto: 'literal';
  readonly codigo_infraccion: string;
  readonly literal: string;
  readonly esperado: BloqueCorpusSql;
  readonly nuevo: BloqueCorpusSql;
}

export type CambioCorpus = CambioInfraccion | CambioLiteral;

export interface FilaDiff {
  readonly objeto: 'infraccion' | 'literal';
  readonly clave: string;
  readonly campo: string;
  readonly antes: string;
  readonly despues: string;
}

export interface ResumenPublicacion {
  readonly total: number;
  readonly infracciones: number;
  readonly literales: number;
  readonly verificaciones: number;
  readonly retiros: number;
  readonly noAplica: number;
}

export function estadoInfraccion(fila: InfraccionAdmin): BorradorCorpus {
  return { descripcion: fila.descripcion, fuenteNormativa: fila.fuente_normativa, vigente: fila.vigente, verificado: fila.verificado, aplica: fila.aplica };
}

export function estadoLiteral(fila: LiteralAdmin): BorradorCorpus {
  return { descripcion: fila.descripcion, fuenteNormativa: fila.fuente_normativa, vigente: fila.vigente, verificado: fila.verificado, aplica: fila.aplica };
}

/** Traduce el borrador de pantalla (camelCase) al bloque SQL exacto que exige la RPC (snake_case). */
export function aBloqueCorpusSql(borrador: BorradorCorpus): BloqueCorpusSql {
  return {
    descripcion: borrador.descripcion,
    fuente_normativa: borrador.fuenteNormativa,
    vigente: borrador.vigente,
    verificado: borrador.verificado,
    aplica: borrador.aplica,
  };
}

/** La base exige descripción y cita no vacías; se valida en el navegador antes de publicar. */
export function validarFilaCorpus(borrador: BorradorCorpus): string[] {
  const errores: string[] = [];
  if (!borrador.descripcion.trim()) errores.push('La descripción no puede quedar vacía.');
  if (!borrador.fuenteNormativa.trim()) errores.push('La fuente normativa no puede quedar vacía.');
  return errores;
}

function sinCambios(a: BorradorCorpus, b: BorradorCorpus): boolean {
  return (
    a.descripcion === b.descripcion &&
    a.fuenteNormativa === b.fuenteNormativa &&
    a.vigente === b.vigente &&
    a.verificado === b.verificado &&
    a.aplica === b.aplica
  );
}

/** Un cambio nulo es un no-op: no viaja a la base. El bloque se emite con las claves del contrato SQL. */
export function crearCambioInfraccion(codigo: string, esperado: BorradorCorpus, nuevo: BorradorCorpus): CambioInfraccion | null {
  if (sinCambios(esperado, nuevo)) return null;
  return { op: 'actualizar', objeto: 'infraccion', codigo, esperado: aBloqueCorpusSql(esperado), nuevo: aBloqueCorpusSql(nuevo) };
}

export function crearCambioLiteral(
  codigoInfraccion: string,
  literal: string,
  esperado: BorradorCorpus,
  nuevo: BorradorCorpus,
): CambioLiteral | null {
  if (sinCambios(esperado, nuevo)) return null;
  return {
    op: 'actualizar',
    objeto: 'literal',
    codigo_infraccion: codigoInfraccion,
    literal,
    esperado: aBloqueCorpusSql(esperado),
    nuevo: aBloqueCorpusSql(nuevo),
  };
}

/** Filtra no-ops y ordena por objeto (códigos antes que literales), código y literal. */
export function construirPublicacionCorpus(cambios: readonly (CambioCorpus | null)[]): CambioCorpus[] {
  const lista = cambios.filter((c): c is CambioCorpus => c !== null);
  const codigo = (c: CambioCorpus): string => (c.objeto === 'infraccion' ? c.codigo : c.codigo_infraccion);
  const literal = (c: CambioCorpus): string => (c.objeto === 'literal' ? c.literal : '');
  return [...lista].sort((a, b) => {
    if (a.objeto !== b.objeto) return a.objeto === 'infraccion' ? -1 : 1;
    const ca = codigo(a);
    const cb = codigo(b);
    if (ca !== cb) return ca < cb ? -1 : 1;
    const la = literal(a);
    const lb = literal(b);
    return la < lb ? -1 : la > lb ? 1 : 0;
  });
}

/** Filas del diff legible: solo los campos que cambian, con su valor anterior y nuevo. */
export function diffPublicacion(cambios: readonly CambioCorpus[]): FilaDiff[] {
  const mostrar = (v: boolean | string): string => (typeof v === 'boolean' ? (v ? 'Sí' : 'No') : v);
  const filas: FilaDiff[] = [];
  for (const c of cambios) {
    const objeto = c.objeto;
    const clave = c.objeto === 'infraccion' ? c.codigo : `${c.codigo_infraccion} ${c.literal}`;
    if (c.esperado.descripcion !== c.nuevo.descripcion) {
      filas.push({ objeto, clave, campo: 'descripcion', antes: c.esperado.descripcion, despues: c.nuevo.descripcion });
    }
    if (c.esperado.fuente_normativa !== c.nuevo.fuente_normativa) {
      filas.push({ objeto, clave, campo: 'fuente_normativa', antes: c.esperado.fuente_normativa, despues: c.nuevo.fuente_normativa });
    }
    if (c.esperado.vigente !== c.nuevo.vigente) {
      filas.push({ objeto, clave, campo: 'vigente', antes: mostrar(c.esperado.vigente), despues: mostrar(c.nuevo.vigente) });
    }
    if (c.esperado.verificado !== c.nuevo.verificado) {
      filas.push({ objeto, clave, campo: 'verificado', antes: mostrar(c.esperado.verificado), despues: mostrar(c.nuevo.verificado) });
    }
    if (c.esperado.aplica !== c.nuevo.aplica) {
      filas.push({ objeto, clave, campo: 'aplica', antes: mostrar(c.esperado.aplica), despues: mostrar(c.nuevo.aplica) });
    }
  }
  return filas;
}

export function resumirPublicacion(cambios: readonly CambioCorpus[]): ResumenPublicacion {
  let infracciones = 0;
  let literales = 0;
  let verificaciones = 0;
  let retiros = 0;
  let noAplica = 0;
  for (const c of cambios) {
    if (c.objeto === 'infraccion') infracciones += 1;
    else literales += 1;
    if (c.nuevo.verificado && !c.esperado.verificado) verificaciones += 1;
    if (!c.nuevo.vigente && c.esperado.vigente) retiros += 1;
    if (!c.nuevo.aplica && c.esperado.aplica) noAplica += 1;
  }
  return { total: cambios.length, infracciones, literales, verificaciones, retiros, noAplica };
}
