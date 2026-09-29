import { Constants } from '@contratos/generated/database.types';

import { accionesPermitidas } from './acciones-decision';
import {
  ACLARACION_ACCIONES_POSIBLES,
  GUIA_ESTADOS,
  GUIA_ESTADOS_ANALISIS,
  GUIA_EVENTOS_CUSTODIA,
  GUIA_NUNCA,
  ORIENTACION_EVENTOS_PENDIENTES,
  ROTULO_ACCIONES_POSIBLES,
  TRANSICIONES,
  etiquetaPersonal,
  guiaEstado,
  transicionPermitida,
} from './estados-guia';
import { presentarEstado } from '../ui/estados';

/**
 * T08 — la guía de estados de la UI es una adaptación operativa (lenguaje de revisión) de guia-estados.md y es
 * exhaustiva frente a los enums generados: un valor nuevo de `estado_reporte`, `estado_analisis` o `accion_custodia`
 * rompe estas pruebas hasta que se documente.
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

  it('cada estado tiene significado, actualizado por, qué hacer, qué no hacer, siguiente paso y eventos del enum', () => {
    const acciones = new Set<string>(Constants.public.Enums.accion_custodia);
    for (const ficha of Object.values(GUIA_ESTADOS)) {
      expect(ficha.significado.length).toBeGreaterThan(20);
      expect(['el sistema', 'una persona que revisa', 'el sistema o una persona que revisa']).toContain(ficha.actualizado_por);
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
      expect(e.que_ocurrio && e.que_comprobar && e.cuando_pedir_ayuda).toBeTruthy();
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

describe('estados-guia — lenguaje de revisión, sin detalle técnico', () => {
  it('los seis estados de análisis tienen su etiqueta humana exacta', () => {
    const etiquetas = Object.fromEntries(Object.values(GUIA_ESTADOS_ANALISIS).map((f) => [f.estado, f.etiqueta]));
    expect(etiquetas).toEqual({
      pendiente: 'En espera',
      en_proceso: 'En curso',
      completado: 'Terminado',
      incompleto: 'Necesita revisión',
      fallido: 'No se completó',
      cancelado: 'Cancelado',
    });
  });

  it('la ficha de evento expone los tres campos de lenguaje claro', () => {
    for (const e of Object.values(GUIA_EVENTOS_CUSTODIA)) {
      expect(e.que_ocurrio.length).toBeGreaterThan(10);
      expect(e.que_comprobar.length).toBeGreaterThan(5);
      expect(e.cuando_pedir_ayuda.length).toBeGreaterThan(10);
      expect(e).not.toHaveProperty('emisor');
      expect(e).not.toHaveProperty('alarmas');
      expect(e).not.toHaveProperty('significado');
      expect(e).not.toHaveProperty('que_revisar');
    }
  });

  it('la orientación de hitos pendientes escala a administración sin declarar falla automática', () => {
    expect(ORIENTACION_EVENTOS_PENDIENTES).toContain('contacta con administración');
    expect(ORIENTACION_EVENTOS_PENDIENTES).toContain('persona técnica');
    expect(ORIENTACION_EVENTOS_PENDIENTES).toContain('todavía no estén registrados no significa automáticamente que haya un problema');
    // Ningún evento convierte por sí solo su ausencia en una condición de falla o alarma.
    for (const e of Object.values(GUIA_EVENTOS_CUSTODIA)) {
      expect(e.cuando_pedir_ayuda).not.toContain('Todavía no');
      expect(e.cuando_pedir_ayuda).not.toContain('no está registrado');
    }
  });

  it('el rótulo y la aclaración de acciones expresan posibilidades, no permisos', () => {
    expect(ROTULO_ACCIONES_POSIBLES).toBe('Decisiones posibles en este estado');
    expect(ACLARACION_ACCIONES_POSIBLES).toContain('pueden corresponder a este estado');
    expect(ACLARACION_ACCIONES_POSIBLES).toContain('depende del caso y de tus permisos');
  });

  it('ningún valor visible nombra productor técnico, algoritmo ni campo interno', () => {
    const visibles = [
      ...Object.values(GUIA_ESTADOS).flatMap((f) => [f.significado, f.actualizado_por, f.siguiente_paso, ...f.que_hacer, ...f.que_no_hacer]),
      ...Object.values(GUIA_ESTADOS_ANALISIS).flatMap((f) => [f.etiqueta, f.significado, f.que_hacer, f.que_no_hacer]),
      ...Object.values(GUIA_EVENTOS_CUSTODIA).flatMap((f) => [f.que_ocurrio, f.que_comprobar, f.cuando_pedir_ayuda]),
      ...GUIA_NUNCA.flatMap((r) => [r.regla, r.porque]),
    ].join(' ');
    for (const prohibido of ['Emisor', 'Trigger', 'Ed25519', 'SHA-256', 'disponible_en', 'latido_en', 'worker', 'trigger', 'payload', 'N+1']) {
      expect(visibles).not.toContain(prohibido);
    }
    // El copy visible no nombra firma ni mecanismo de ejecución, ni expone bandas técnicas crudas.
    expect(visibles).not.toMatch(/\bfirmad[ao]\b/i);
    expect(visibles).not.toContain('por qué vía');
    expect(visibles).not.toMatch(/\bbandas?\b/i);
  });

  it('tutea, como pide la marca: sin voseo en ningún texto visible', () => {
    const visibles = [
      ORIENTACION_EVENTOS_PENDIENTES,
      ...Object.values(GUIA_ESTADOS).flatMap((f) => [f.significado, f.siguiente_paso, ...f.que_hacer, ...f.que_no_hacer]),
      ...Object.values(GUIA_ESTADOS_ANALISIS).flatMap((f) => [f.significado, f.que_hacer, f.que_no_hacer]),
      ...Object.values(GUIA_EVENTOS_CUSTODIA).flatMap((f) => [f.que_ocurrio, f.que_comprobar, f.cuando_pedir_ayuda]),
      ...GUIA_NUNCA.flatMap((r) => [r.regla, r.porque]),
    ].join(' ');
    expect(visibles).not.toMatch(/\b(vos|necesitás|contactá|podés|tenés|querés|revisá|confirmá|consultá|pedí|indicá)\b/iu);
    expect(ORIENTACION_EVENTOS_PENDIENTES).toContain('Si necesitas más información, contacta con administración');
    expect(GUIA_ESTADOS.en_revision.que_no_hacer).toContain('Decidir un reporte que tú mismo creaste.');
  });
});

describe('estados-guia — ciclo de vida (§1) y «qué no hacer nunca» (§7)', () => {
  it('TRANSICIONES cubre cada estado del enum y solo apunta a estados del enum', () => {
    const estados = new Set<string>(Constants.public.Enums.estado_reporte);
    expect(ordenado(Object.keys(TRANSICIONES))).toEqual(ordenado(Constants.public.Enums.estado_reporte));
    for (const destinos of Object.values(TRANSICIONES)) for (const d of destinos) expect(estados.has(d)).toBe(true);
  });

  it('las decisiones humanas salen de en_revision y, de error_analisis, solo devolver o rechazar; purgado es terminal', () => {
    expect(transicionPermitida('en_revision', 'aprobado')).toBe(true);
    expect(transicionPermitida('error_analisis', 'devuelto')).toBe(true);
    // Tras un reanálisis fallido la única salida es rechazar sin resultado del análisis (guia-estados.md §1).
    expect(TRANSICIONES.error_analisis).toEqual(['en_analisis', 'devuelto', 'rechazado']);
    expect(transicionPermitida('error_analisis', 'aprobado')).toBe(false);
    expect(transicionPermitida('error_analisis', 'duplicado')).toBe(false);
    expect(transicionPermitida('en_analisis', 'aprobado')).toBe(false);
    expect(transicionPermitida('recibido', 'en_revision')).toBe(false);
    expect(TRANSICIONES.purgado).toEqual([]);
    expect(transicionPermitida('zz', 'aprobado')).toBe(false);
  });

  it('error de análisis: devolver en el primer error y rechazar sin resultado del análisis, con «Evidencia insuficiente» u «Otro», si el reanálisis falla', () => {
    const ficha = GUIA_ESTADOS.error_analisis;
    const texto = [...ficha.que_hacer, ...ficha.que_no_hacer, ficha.siguiente_paso].join(' ');
    expect(texto).not.toContain('Aprobar o rechazar sin un resultado del análisis');
    expect(ficha.que_hacer.join(' ')).toContain('En el primer error');
    expect(ficha.que_hacer.join(' ')).toContain('rechazar sin resultado del análisis, con la categoría «Evidencia insuficiente» u «Otro»');
    expect(ficha.que_no_hacer).toContain('Rechazar en el primer error: primero se devuelve para un nuevo análisis.');
    expect(ficha.que_no_hacer).toContain('Aprobar o marcar como duplicado.');
    expect(ficha.siguiente_paso).toContain('una persona lo rechaza y el caso se cierra');
    expect(GUIA_ESTADOS.rechazado.significado).toContain('cuando un nuevo análisis también falló');
  });

  it('cada regla de §7 dice qué y por qué', () => {
    expect(GUIA_NUNCA.length).toBeGreaterThanOrEqual(10);
    for (const r of GUIA_NUNCA) expect(r.regla.length > 5 && r.porque.length > 10).toBe(true);
  });
});
