import { Constants } from '@contratos/generated/database.types';

import { accionesPermitidas } from './acciones-decision';
import {
  GUIA_ESTADOS,
  GUIA_ESTADOS_ANALISIS,
  GUIA_EVENTOS_CUSTODIA,
  GUIA_NUNCA,
  TRANSICIONES,
  etiquetaPersonal,
  guiaEstado,
  transicionPermitida,
} from './estados-guia';
import { presentarEstado } from '../ui/estados';

/**
 * T08 — la guía de estados de la UI replica guia-estados.md y es exhaustiva frente a los enums generados: un valor nuevo
 * de `estado_reporte`, `estado_analisis` o `accion_custodia` rompe estas pruebas hasta que se documente.
 */

const ordenado = (valores: readonly string[]) => [...valores].sort();

describe('estados-guia — exhaustividad frente al tipo generado', () => {
  it('una ficha por cada valor de estado_reporte, ni más ni menos', () => {
    expect(ordenado(Object.keys(GUIA_ESTADOS))).toEqual(ordenado(Constants.public.Enums.estado_reporte));
  });

  it('una ficha por cada valor de estado_analisis', () => {
    expect(ordenado(Object.keys(GUIA_ESTADOS_ANALISIS))).toEqual(ordenado(Constants.public.Enums.estado_analisis));
  });

  it('una ficha por cada uno de los 23 valores de accion_custodia', () => {
    expect(Constants.public.Enums.accion_custodia).toHaveLength(23);
    expect(ordenado(Object.keys(GUIA_EVENTOS_CUSTODIA))).toEqual(ordenado(Constants.public.Enums.accion_custodia));
  });

  it('cada ficha se nombra con su propia clave', () => {
    for (const [clave, ficha] of Object.entries(GUIA_ESTADOS)) expect(ficha.estado).toBe(clave);
    for (const [clave, ficha] of Object.entries(GUIA_ESTADOS_ANALISIS)) expect(ficha.estado).toBe(clave);
    for (const [clave, ficha] of Object.entries(GUIA_EVENTOS_CUSTODIA)) expect(ficha.accion).toBe(clave);
  });
});

describe('estados-guia — campos derivados, no copiados', () => {
  it('la etiqueta ciudadana y el tono salen de presentarEstado()', () => {
    for (const estado of Constants.public.Enums.estado_reporte) {
      expect(GUIA_ESTADOS[estado].etiqueta_ciudadana).toBe(presentarEstado(estado).etiqueta);
      expect(GUIA_ESTADOS[estado].tono).toBe(presentarEstado(estado).tono);
    }
  });

  it('las acciones permitidas salen de accionesPermitidas()', () => {
    for (const estado of Constants.public.Enums.estado_reporte) {
      expect(GUIA_ESTADOS[estado].acciones_permitidas).toEqual(accionesPermitidas(estado));
    }
    expect(GUIA_ESTADOS.en_revision.acciones_permitidas).toEqual(['aprobar', 'rechazar', 'devolver', 'marcar_duplicado']);
    expect(GUIA_ESTADOS.error_analisis.acciones_permitidas).toEqual(['devolver']);
  });
});

describe('estados-guia — contenido de guia-estados.md', () => {
  it('etiquetas del personal de §2.1', () => {
    const etiquetas = Object.fromEntries(Object.values(GUIA_ESTADOS).map((f) => [f.estado, f.etiqueta_personal]));
    expect(etiquetas).toEqual({
      recibido: 'Recibido',
      en_analisis: 'En análisis',
      error_analisis: 'Error de análisis',
      en_revision: 'En revisión',
      devuelto: 'Devuelto a análisis',
      aprobado: 'Aprobado',
      rechazado: 'Rechazado',
      duplicado: 'Duplicado',
      descartado: 'Descartado por el análisis',
      purgado: 'Purgado por retención',
    });
  });

  it('cada estado tiene significado, quién lo produce, qué hacer, qué no hacer, siguiente paso y eventos del enum', () => {
    const acciones = new Set<string>(Constants.public.Enums.accion_custodia);
    for (const ficha of Object.values(GUIA_ESTADOS)) {
      expect(ficha.significado.length).toBeGreaterThan(20);
      expect(ficha.quien_lo_produce.length).toBeGreaterThan(3);
      expect(ficha.que_hacer.length).toBeGreaterThan(0);
      expect(ficha.que_no_hacer.length).toBeGreaterThan(0);
      expect(ficha.siguiente_paso.length).toBeGreaterThan(3);
      expect(ficha.eventos_custodia.length).toBeGreaterThan(0);
      for (const e of ficha.eventos_custodia) expect(acciones.has(e)).toBe(true);
    }
    expect(GUIA_ESTADOS.recibido.eventos_custodia.slice(0, 2)).toEqual(['reporte_creado', 'expediente_asignado']);
  });

  it('solo decision_registrada puede ir firmado', () => {
    const firmados = Object.values(GUIA_EVENTOS_CUSTODIA)
      .filter((e) => e.firmado)
      .map((e) => e.accion);
    expect(firmados).toEqual(['decision_registrada']);
    for (const e of Object.values(GUIA_EVENTOS_CUSTODIA)) {
      expect(e.significado && e.emisor && e.que_revisar && e.alarmas).toBeTruthy();
    }
  });

  it('guiaEstado y etiquetaPersonal toleran valores fuera del enum', () => {
    expect(guiaEstado('en_revision')?.etiqueta_personal).toBe('En revisión');
    expect(guiaEstado('zz')).toBeNull();
    expect(guiaEstado(null)).toBeNull();
    expect(etiquetaPersonal('descartado')).toBe('Descartado por el análisis');
    expect(etiquetaPersonal(undefined)).toBe('Sin estado');
  });
});

describe('estados-guia — ciclo de vida (§1) y «qué no hacer nunca» (§7)', () => {
  it('TRANSICIONES cubre cada estado del enum y solo apunta a estados del enum', () => {
    const estados = new Set<string>(Constants.public.Enums.estado_reporte);
    expect(ordenado(Object.keys(TRANSICIONES))).toEqual(ordenado(Constants.public.Enums.estado_reporte));
    for (const destinos of Object.values(TRANSICIONES)) for (const d of destinos) expect(estados.has(d)).toBe(true);
  });

  it('las decisiones humanas solo salen de en_revision (y devolver de error_analisis); purgado es terminal', () => {
    expect(transicionPermitida('en_revision', 'aprobado')).toBe(true);
    expect(transicionPermitida('error_analisis', 'devuelto')).toBe(true);
    expect(transicionPermitida('en_analisis', 'aprobado')).toBe(false);
    expect(transicionPermitida('recibido', 'en_revision')).toBe(false);
    expect(TRANSICIONES.purgado).toEqual([]);
    expect(transicionPermitida('zz', 'aprobado')).toBe(false);
  });

  it('cada regla de §7 dice qué y por qué', () => {
    expect(GUIA_NUNCA.length).toBeGreaterThanOrEqual(10);
    for (const r of GUIA_NUNCA) expect(r.regla.length > 5 && r.porque.length > 10).toBe(true);
  });
});
