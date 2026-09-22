import { Constants } from '@contratos/generated/database.types';

import {
  DESCRIPCION_GRUPO,
  ETIQUETA_GRUPO,
  GRUPOS_ESTADO,
  GRUPO_DE_ESTADO,
  ORDEN_GRUPOS,
  SIN_FILTROS,
  aParams,
  esFechaCivil,
  fechaCivilEnBogota,
  filtrarHistorial,
  grupoDe,
  hayFiltros,
  hoyEnBogota,
  leerFiltrosDeParams,
  presetActivo,
  rangoUltimosDias,
  resumirHistorial,
  sumarDiasCivil,
  type FilaHistorial,
} from './historial.logica';

/** S5 / S6 — grupos ↔ enum, filtros por grupo y rango, resumen y query params sin PII. */

const fila = (estado: FilaHistorial['estado'], analisis_creado_en: string | null): FilaHistorial => ({ estado, analisis_creado_en });

const FILAS: FilaHistorial[] = [
  fila('recibido', '2026-09-21T15:00:00Z'),
  fila('en_analisis', '2026-09-20T15:00:00Z'),
  fila('en_revision', '2026-09-10T15:00:00Z'),
  fila('devuelto', '2026-08-01T15:00:00Z'),
  fila('aprobado', '2026-07-01T15:00:00Z'),
  fila('rechazado', null),
  fila('purgado', '2026-01-01T15:00:00Z'),
  fila('error_analisis', '2026-09-22T03:00:00Z'), // 21-sep 22:00 en Bogotá
  fila(null, '2026-09-21T15:00:00Z'),
];

describe('historial.logica — grupos', () => {
  it('los 5 grupos cubren exactamente los 10 valores del enum, sin repetir', () => {
    const enumerado = [...Constants.public.Enums.estado_reporte].sort();
    const agrupados = ORDEN_GRUPOS.flatMap((g) => GRUPOS_ESTADO[g]).sort();
    expect(agrupados).toEqual(enumerado);
    expect(Object.keys(GRUPO_DE_ESTADO).sort()).toEqual(enumerado);
    expect(enumerado).toHaveLength(10);
  });

  it('asigna cada estado a su grupo', () => {
    expect(GRUPOS_ESTADO).toEqual({
      enviados: ['recibido', 'en_analisis'],
      en_revision: ['en_revision', 'devuelto'],
      decididos: ['aprobado', 'rechazado', 'duplicado', 'descartado'],
      archivados: ['purgado'],
      con_incidencia: ['error_analisis'],
    });
    expect(grupoDe('devuelto')).toBe('en_revision');
    expect(grupoDe(null)).toBeNull();
    expect(grupoDe('')).toBeNull();
    expect(grupoDe('inventado')).toBeNull();
  });

  it('cada grupo tiene etiqueta y descripción sin jerga de puntaje', () => {
    for (const g of ORDEN_GRUPOS) {
      expect(ETIQUETA_GRUPO[g]).toBeTruthy();
      expect(`${ETIQUETA_GRUPO[g]} ${DESCRIPCION_GRUPO[g]}`).not.toMatch(/score|señal|confianza|puntaje/i);
    }
  });
});

describe('historial.logica — fechas', () => {
  it('valida fechas civiles reales', () => {
    expect(esFechaCivil('2026-09-22')).toBe(true);
    expect(esFechaCivil('2026-02-30')).toBe(false);
    expect(esFechaCivil('2026-9-22')).toBe(false);
    expect(esFechaCivil(20260922)).toBe(false);
    expect(esFechaCivil(null)).toBe(false);
  });

  it('lleva instantes a la fecha de Bogotá', () => {
    expect(fechaCivilEnBogota('2026-09-22T03:00:00Z')).toBe('2026-09-21');
    expect(fechaCivilEnBogota('no-es-fecha')).toBeNull();
    expect(fechaCivilEnBogota(null)).toBeNull();
    expect(hoyEnBogota(new Date('2026-09-22T04:59:00Z'))).toBe('2026-09-21');
    expect(hoyEnBogota().length).toBe(10);
  });

  it('suma días y arma presets', () => {
    expect(sumarDiasCivil('2026-03-01', -1)).toBe('2026-02-28');
    expect(rangoUltimosDias(7, '2026-09-22')).toEqual({ desde: '2026-09-16', hasta: '2026-09-22' });
    expect(rangoUltimosDias(0, '2026-09-22')).toEqual({ desde: '2026-09-22', hasta: '2026-09-22' });
    expect(presetActivo({ grupo: null, ...rangoUltimosDias(30, '2026-09-22') }, '2026-09-22')).toBe(30);
    expect(presetActivo({ grupo: null, desde: '2026-09-01', hasta: '2026-09-22' }, '2026-09-22')).toBeNull();
    expect(presetActivo(SIN_FILTROS, '2026-09-22')).toBeNull();
  });
});

describe('historial.logica — filtrar y resumir', () => {
  it('sin filtros devuelve todo en el mismo orden', () => {
    expect(filtrarHistorial(FILAS, SIN_FILTROS)).toEqual(FILAS);
    expect(hayFiltros(SIN_FILTROS)).toBe(false);
  });

  it('«En revisión» + últimos 30 días deja solo en_revision/devuelto en el rango (S5)', () => {
    const filtros = { grupo: 'en_revision' as const, ...rangoUltimosDias(30, '2026-09-22') };
    expect(hayFiltros(filtros)).toBe(true);
    expect(filtrarHistorial(FILAS, filtros).map((f) => f.estado)).toEqual(['en_revision']);
  });

  it('el rango es inclusivo, usa la fecha de Bogotá y excluye filas sin fecha', () => {
    const solo21 = filtrarHistorial(FILAS, { grupo: null, desde: '2026-09-21', hasta: '2026-09-21' });
    expect(solo21.map((f) => f.estado)).toEqual(['recibido', 'error_analisis', null]);
    expect(filtrarHistorial(FILAS, { grupo: null, desde: '2026-09-20', hasta: null }).map((f) => f.estado)).toEqual([
      'recibido',
      'en_analisis',
      'error_analisis',
      null,
    ]);
    expect(filtrarHistorial(FILAS, { grupo: null, desde: null, hasta: '2026-01-31' }).map((f) => f.estado)).toEqual(['purgado']);
    expect(filtrarHistorial(FILAS, { grupo: 'decididos', desde: '2026-01-01', hasta: null }).map((f) => f.estado)).toEqual(['aprobado']);
  });

  it('un grupo sin coincidencias devuelve una lista vacía', () => {
    expect(filtrarHistorial([fila('recibido', null)], { grupo: 'archivados', desde: null, hasta: null })).toEqual([]);
  });

  it('resume por grupo con los 5 grupos siempre presentes (S6)', () => {
    expect(resumirHistorial(FILAS)).toEqual({ enviados: 2, en_revision: 2, decididos: 2, archivados: 1, con_incidencia: 1 });
    expect(resumirHistorial([])).toEqual({ enviados: 0, en_revision: 0, decididos: 0, archivados: 0, con_incidencia: 0 });
  });
});

describe('historial.logica — query params', () => {
  it('lee filtros válidos de un objeto o de un lector tipo ParamMap', () => {
    const params = { estado: 'decididos', desde: '2026-09-01', hasta: '2026-09-22' };
    expect(leerFiltrosDeParams(params)).toEqual({ grupo: 'decididos', desde: '2026-09-01', hasta: '2026-09-22' });
    const mapa = new Map(Object.entries(params));
    expect(leerFiltrosDeParams((k) => mapa.get(k) ?? null)).toEqual({ grupo: 'decididos', desde: '2026-09-01', hasta: '2026-09-22' });
  });

  it('params inválidos → sin ese filtro; desde > hasta descarta el rango', () => {
    expect(leerFiltrosDeParams({ estado: 'score', desde: 'ayer', hasta: '2026-13-01' })).toEqual(SIN_FILTROS);
    expect(leerFiltrosDeParams({ estado: 'enviados', desde: '2026-09-22', hasta: '2026-09-01' })).toEqual({
      grupo: 'enviados',
      desde: null,
      hasta: null,
    });
    expect(leerFiltrosDeParams({})).toEqual(SIN_FILTROS);
  });

  it('aParams serializa solo el grupo y fechas ISO; null borra el parámetro', () => {
    expect(aParams({ grupo: 'en_revision', desde: '2026-09-01', hasta: null })).toEqual({ estado: 'en_revision', desde: '2026-09-01', hasta: null });
    expect(aParams(SIN_FILTROS)).toEqual({ estado: null, desde: null, hasta: null });
    expect(aParams({ grupo: null, desde: '2026-09-22', hasta: '2026-09-01' })).toEqual({ estado: null, desde: null, hasta: null });
  });
});
