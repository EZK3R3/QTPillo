import { fraccion } from '../estadistica.logica';
import type { MetasCargadas } from '../metricas.service';
import { ultimasPorFamilia } from './benchmark.logica';
import {
  BENCH_PILOTO,
  BENCH_VACIO,
  PENDIENTE,
  PROCEDENCIA,
  PRODUCCION,
  entradas,
  listo,
  metas,
  vivo,
} from './evaluacion.fixtures';
import {
  COLUMNAS_EVIDENCIA,
  EXPLICACION_RAZON,
  FILAS_EVIDENCIA,
  SIN_MEDICION_COMPARABLE,
  coberturaMetas,
  comparableConMeta,
  construirMapa,
  filasConEvidencia,
  kpisResumen,
  mapaPendiente,
  metaDeFila,
  type CeldaEvidencia,
  type ColumnaEvidencia,
  type FilaEvidencia,
  type FilaMapa,
} from './mapa-evidencia.logica';
import type { EvidenciaProduccion } from './produccion.logica';
import { SOMBRA_COMPLETA, SOMBRA_VACIA } from './sombra.fixtures';
import type { SombraCargada } from './sombra.logica';

function celda(mapa: readonly FilaMapa[], fila: FilaEvidencia, columna: ColumnaEvidencia): CeldaEvidencia {
  return mapa.find((f) => f.id === fila)!.celdas[columna];
}

describe('mapa-evidencia.logica — forma', () => {
  it('12 filas × 4 columnas en el orden del diseño', () => {
    const mapa = construirMapa(entradas());
    expect(FILAS_EVIDENCIA).toHaveLength(12);
    expect(mapa.map((f) => f.id)).toEqual([
      'fraude-recaptura',
      'fraude-editada',
      'fraude-ia_generada',
      'fraude-duplicada',
      'fraude-sistema',
      'codigo',
      'ocr',
      'latencia-p50',
      'latencia-p95',
      'integridad',
      'inyeccion',
      'cobertura-real',
    ]);
    expect(COLUMNAS_EVIDENCIA.map((c) => c.etiqueta)).toEqual(['Benchmark', 'Producción', 'Base en vivo', 'Meta']);
    for (const f of mapa) for (const c of COLUMNAS_EVIDENCIA) expect(['medido', 'sin_medicion', 'no_aplica']).toContain(f.celdas[c.id].estado);
  });

  it('con todas las fuentes cargando, cada celda que depende de una fuente está pendiente; lo que no aplica ya se sabe', () => {
    const mapa = construirMapa({ origen: 'real', benchmark: PENDIENTE, sombra: PENDIENTE, produccion: PENDIENTE, vivo: PENDIENTE, metas: PENDIENTE });
    expect(mapaPendiente(mapa)).toBe(true);
    expect(celda(mapa, 'codigo', 'benchmark').estado).toBe('pendiente');
    expect(celda(mapa, 'fraude-sistema', 'benchmark')).toMatchObject({ estado: 'no_aplica', razon: 'mide_la_decision' });
    expect(celda(mapa, 'ocr', 'produccion')).toMatchObject({ estado: 'no_aplica', razon: 'sin_placa_confirmada' });
    expect(celda(mapa, 'integridad', 'vivo').estado).toBe('pendiente');
    expect(celda(mapa, 'integridad', 'meta').estado).toBe('pendiente');
    expect(celda(mapa, 'fraude-sistema', 'meta')).toMatchObject({ estado: 'no_aplica', razon: 'sin_meta_aplicable' });
    const kpis = kpisResumen(mapa, PENDIENTE);
    expect(kpis.map((k) => k.testid)).toEqual(['kpi-integridad', 'kpi-sospecha', 'kpi-codigo', 'kpi-latencia', 'kpi-evidencia', 'kpi-sombra']);
    expect(kpis.every((k) => k.pendiente)).toBe(true);
  });
});

describe('mapa-evidencia.logica — Benchmark', () => {
  it('fraude del sistema desde los conteos: F1 con precisión y recall como x de n e IC; sin chip de sombra', () => {
    const c = celda(construirMapa(entradas()), 'fraude-recaptura', 'benchmark');
    expect(c).toMatchObject({ estado: 'medido', texto: 'F1 84,2 %', x: 8, n: 10, chips: ['n_pequeno'] });
    expect(c.detalle).toContain('Precisión 80,0 % (8 de 10; IC 95 %:');
    expect(c.detalle).toContain('Recall 88,9 % (8 de 9;');
    expect(c.procedencia).toContain('Benchmark · Corrida del');
    expect(c.fecha).not.toBe('');
  });

  it('una categoría sin positivos ni negativos predichos no es calculable', () => {
    const b = ultimasPorFamilia([{ procedencia: PROCEDENCIA, bloques: { fraude: [{ categoria: 'duplicada', vp: 0, fp: 0, fn: 0, vn: 5, precision: null, recall: null, f1: null }] } }]);
    const c = celda(construirMapa(entradas({ benchmark: listo(b) })), 'fraude-duplicada', 'benchmark');
    expect(c).toMatchObject({ estado: 'sin_medicion', texto: 'No calculable (n = 0)', razon: 'sin_muestras' });
  });

  it('sin la categoría en el benchmark se usa el detector en sombra: recaptura en el corte declarado («3 de 4»), editada desde splicing, IA como rango', () => {
    const mapa = construirMapa(entradas({ benchmark: listo(BENCH_PILOTO) }));
    const recaptura = celda(mapa, 'fraude-recaptura', 'benchmark');
    expect(recaptura).toMatchObject({ estado: 'medido', texto: 'F1 66,7 %', x: 3, n: 4, chips: ['sombra', 'n_pequeno'] });
    expect(recaptura.detalle).toContain('3 de 4');
    expect(recaptura.detalle).toContain('IC 95 %');
    expect(recaptura.procedencia).toContain('corte 0,5');
    const editada = celda(mapa, 'fraude-editada', 'benchmark');
    expect(editada).toMatchObject({ estado: 'medido', texto: 'F1 75,0 %', chips: ['sombra', 'n_pequeno'] });
    expect(editada.detalle).toContain('candidato catnet');
    const ia = celda(mapa, 'fraude-ia_generada', 'benchmark');
    expect(ia).toMatchObject({ estado: 'medido', valor: null, texto: 'F1 66,7 %–80,0 %', chips: ['sombra', 'no_oficial'] });
    expect(ia.detalle).toContain('no se elige «el mejor»');
    expect(celda(mapa, 'fraude-duplicada', 'benchmark')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_detector' });
  });

  it('candidatos con el mismo F1 se muestran como un solo valor; ninguno calculable → sin medición', () => {
    const ia = SOMBRA_COMPLETA.ia_generada as Extract<SombraCargada['ia_generada'], { estado: 'ok' }>;
    const iguales: SombraCargada = {
      ...SOMBRA_COMPLETA,
      ia_generada: { ...ia, bloque: { ...ia.bloque, resultados: [ia.bloque.resultados[0]!, { ...ia.bloque.resultados[0]!, candidato: 'otro' }] } },
    };
    expect(celda(construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: listo(iguales) })), 'fraude-ia_generada', 'benchmark').texto).toBe('F1 66,7 %');
    const nulos: SombraCargada = { ...SOMBRA_COMPLETA, ia_generada: { ...ia, bloque: { ...ia.bloque, resultados: [{ ...ia.bloque.resultados[0]!, tp: 0, fp: 0, fn: 0 }] } } };
    expect(celda(construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: listo(nulos) })), 'fraude-ia_generada', 'benchmark')).toMatchObject({
      estado: 'sin_medicion',
      razon: 'sin_muestras',
    });
  });

  it('sombra vacía, con error o cargando', () => {
    const vacia = construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: listo(SOMBRA_VACIA) }));
    expect(celda(vacia, 'fraude-recaptura', 'benchmark')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_corrida_familia' });
    expect(celda(vacia, 'fraude-editada', 'benchmark').razon).toBe('sin_corrida_familia');
    const errores: SombraCargada = {
      recaptura: { estado: 'error', codigo: 'MET-CONTRATO', mensaje: 'x' },
      ia_generada: { estado: 'error', codigo: 'MET-ROL', mensaje: 'x' },
      splicing: { estado: 'vacio' },
      excluidos: [],
    };
    const conError = construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: listo(errores) }));
    expect(celda(conError, 'fraude-recaptura', 'benchmark')).toMatchObject({ razon: 'error_lectura', detalle: `${EXPLICACION_RAZON.error_lectura} (MET-CONTRATO)` });
    expect(celda(conError, 'fraude-ia_generada', 'benchmark').detalle).toContain('MET-ROL');
    expect(celda(construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: { estado: 'error', codigo: 'MET-RED' } })), 'fraude-recaptura', 'benchmark').detalle).toContain('MET-RED');
    expect(celda(construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: PENDIENTE })), 'fraude-recaptura', 'benchmark').estado).toBe('pendiente');
  });

  it('código, OCR, latencias, integridad, inyección y cobertura con su x de n, IC y procedencia', () => {
    const mapa = construirMapa(entradas());
    expect(celda(mapa, 'codigo', 'benchmark')).toMatchObject({ estado: 'medido', texto: '85,7 %', x: 36, n: 42 });
    expect(celda(mapa, 'ocr', 'benchmark')).toMatchObject({ texto: '80,0 %', x: 24, n: 30, chips: [] });
    expect(celda(mapa, 'latencia-p50', 'benchmark')).toMatchObject({ texto: '1,8 s', unidad: 'ms', valor: 1800, detalle: 'n = 45 ejecuciones' });
    expect(celda(mapa, 'latencia-p95', 'benchmark')).toMatchObject({ texto: '4,2 s', valor: 4200 });
    expect(celda(mapa, 'integridad', 'benchmark')).toMatchObject({ texto: '100,0 %', x: 45, n: 45 });
    expect(celda(mapa, 'inyeccion', 'benchmark')).toMatchObject({ texto: '5,0 %', x: 1, n: 20, chips: ['n_pequeno'] });
    expect(celda(mapa, 'cobertura-real', 'benchmark')).toMatchObject({ texto: '0,0 %', x: 0, n: 45 });
  });

  it('una familia ausente o sin muestras dice por qué; una latencia sin total también', () => {
    const vacio = construirMapa(entradas({ benchmark: listo(BENCH_VACIO) }));
    for (const fila of ['codigo', 'ocr', 'latencia-p50', 'integridad', 'inyeccion', 'cobertura-real'] as const) {
      expect(celda(vacio, fila, 'benchmark')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_corrida_familia' });
    }
    expect(celda(construirMapa(entradas({ benchmark: listo(BENCH_PILOTO) })), 'latencia-p95', 'benchmark').razon).toBe('sin_corrida_familia');
    const sinMuestras = ultimasPorFamilia([{ procedencia: PROCEDENCIA, bloques: { ocr: { muestras: 0, aciertos: 0, exactitud: null } } }]);
    expect(celda(construirMapa(entradas({ benchmark: listo(sinMuestras) })), 'ocr', 'benchmark')).toMatchObject({
      estado: 'sin_medicion',
      texto: 'No calculable (n = 0)',
      razon: 'sin_muestras',
    });
    const latenciaChica = ultimasPorFamilia([{ procedencia: PROCEDENCIA, bloques: { latencias: [{ etapa: 'total', ejecuciones: 5, p50_ms: 900, p95_ms: 1500 }] } }]);
    expect(celda(construirMapa(entradas({ benchmark: listo(latenciaChica) })), 'latencia-p50', 'benchmark').chips).toEqual(['n_pequeno']);
  });

  it('error de lectura y lectura pendiente del benchmark', () => {
    expect(celda(construirMapa(entradas({ benchmark: { estado: 'error', codigo: 'MET-CONTRATO' } })), 'codigo', 'benchmark').detalle).toContain('MET-CONTRATO');
    expect(celda(construirMapa(entradas({ benchmark: PENDIENTE })), 'codigo', 'benchmark').estado).toBe('pendiente');
  });

  it('con simulado, las celdas de benchmark y producción llevan el chip simulado', () => {
    const mapa = construirMapa(entradas({ origen: 'simulado' }));
    expect(celda(mapa, 'codigo', 'benchmark').chips).toContain('simulado');
    expect(celda(mapa, 'codigo', 'produccion').chips).toContain('simulado');
    expect(celda(construirMapa(entradas({ origen: 'simulado', benchmark: listo(BENCH_VACIO) })), 'fraude-recaptura', 'benchmark').chips).toEqual([
      'sombra',
      'simulado',
      'n_pequeno',
    ]);
  });
});

describe('mapa-evidencia.logica — Producción', () => {
  it('sospecha frente a la persona y código desde las decisiones del periodo', () => {
    const mapa = construirMapa(entradas());
    const sospecha = celda(mapa, 'fraude-sistema', 'produccion');
    expect(sospecha).toMatchObject({ estado: 'medido', texto: 'F1 80,0 %', x: 2, n: 3 });
    expect(sospecha.detalle).toContain('cualquier rechazo');
    expect(sospecha.detalle).toContain('sin verificar: 13');
    expect(sospecha.fecha).toMatch(/–/);
    expect(sospecha.procedencia).toContain('metricas_operacion');
    const codigo = celda(mapa, 'codigo', 'produccion');
    expect(codigo).toMatchObject({ estado: 'medido', texto: '83,3 %', x: 5, n: 6 });
    expect(codigo.detalle).toContain('1 aprobaciones sin propuesta');
  });

  it('lo que producción no puede medir: categoría, placa, integridad y cobertura no aplican; latencia e inyección requieren la continua', () => {
    const mapa = construirMapa(entradas());
    expect(celda(mapa, 'fraude-recaptura', 'produccion')).toMatchObject({ estado: 'no_aplica', razon: 'sin_categoria_humana' });
    expect(celda(mapa, 'ocr', 'produccion').razon).toBe('sin_placa_confirmada');
    expect(celda(mapa, 'integridad', 'produccion').razon).toBe('ver_en_vivo');
    expect(celda(mapa, 'cobertura-real', 'produccion').razon).toBe('solo_corridas');
    expect(celda(mapa, 'latencia-p95', 'produccion')).toMatchObject({ estado: 'sin_medicion', razon: 'requiere_continua' });
    expect(celda(mapa, 'inyeccion', 'produccion').razon).toBe('requiere_continua');
  });

  it('sin decisiones, sin medición; con la fuente continua, latencia e inyección medidas', () => {
    const sinDecisiones: EvidenciaProduccion = { ...PRODUCCION, sospecha: null, codigo: null };
    const mapa = construirMapa(entradas({ produccion: listo(sinDecisiones) }));
    expect(celda(mapa, 'fraude-sistema', 'produccion')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_decisiones' });
    expect(celda(mapa, 'codigo', 'produccion').razon).toBe('sin_decisiones');
    const continua: EvidenciaProduccion = {
      ...PRODUCCION,
      fuente: 'continua',
      sospecha: { ...PRODUCCION.sospecha!, criterio: 'rechazo_por_fraude' },
      codigo: { ...PRODUCCION.codigo!, topK: fraccion(6, 7) },
      latencia: { p50: null, p95: 6100, n: 40 },
      inyeccion: fraccion(2, 50),
      lecturaPlaca: fraccion(13, 16),
    };
    const conContinua = construirMapa(entradas({ produccion: listo(continua) }));
    expect(celda(conContinua, 'fraude-sistema', 'produccion').detalle).toContain('rechazo por fraude');
    expect(celda(conContinua, 'latencia-p95', 'produccion')).toMatchObject({ estado: 'medido', texto: '6,1 s' });
    expect(celda(conContinua, 'latencia-p50', 'produccion')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_analisis_periodo' });
    expect(celda(conContinua, 'inyeccion', 'produccion')).toMatchObject({ estado: 'medido', x: 2, n: 50 });
    expect(celda(conContinua, 'inyeccion', 'produccion').detalle).toContain('tasa de alerta');
    expect(celda(conContinua, 'codigo', 'produccion').procedencia).toContain('evaluación continua');
    expect(celda(conContinua, 'codigo', 'produccion').detalle).toContain('top-k): 6 de 7 (85,7 %)');
    // OCR sigue sin aplicar (la decisión no confirma la placa), con la tasa de lectura como detalle.
    expect(celda(conContinua, 'ocr', 'produccion')).toMatchObject({ estado: 'no_aplica', razon: 'sin_placa_confirmada' });
    expect(celda(conContinua, 'ocr', 'produccion').detalle).toContain('Tasa de lectura en el periodo (no es exactitud): 13 de 16 (81,3 %)');
    expect(celda(mapaConInyeccionVacia(continua), 'inyeccion', 'produccion')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_analisis_periodo' });
  });

  function mapaConInyeccionVacia(p: EvidenciaProduccion) {
    return construirMapa(entradas({ produccion: listo({ ...p, inyeccion: fraccion(0, 0), lecturaPlaca: null }) }));
  }

  it('error y carga de producción', () => {
    expect(celda(construirMapa(entradas({ produccion: { estado: 'error', codigo: 'MET-RANGO' } })), 'codigo', 'produccion').detalle).toContain('MET-RANGO');
    expect(celda(construirMapa(entradas({ produccion: PENDIENTE })), 'fraude-sistema', 'produccion').estado).toBe('pendiente');
  });
});

describe('mapa-evidencia.logica — Base en vivo', () => {
  it('con los datos del piloto: integridad 12 de 12, latencia total sin n, fraude, código, inyección y cobertura', () => {
    const mapa = construirMapa(entradas());
    expect(celda(mapa, 'integridad', 'vivo')).toMatchObject({ estado: 'medido', texto: '100,0 %', x: 12, n: 12, chips: ['n_pequeno'], fecha: 'En vivo' });
    expect(celda(mapa, 'integridad', 'vivo').procedencia).toBe('Base en vivo · v_integridad_cadena');
    expect(celda(mapa, 'latencia-p50', 'vivo')).toMatchObject({ texto: '1,8 s', detalle: 'n no informado por la vista', n: null, chips: [] });
    expect(celda(mapa, 'latencia-p95', 'vivo')).toMatchObject({ texto: '5,4 s' });
    expect(celda(mapa, 'fraude-recaptura', 'vivo')).toMatchObject({ estado: 'medido', x: 3, n: 4 });
    expect(celda(mapa, 'fraude-editada', 'vivo')).toMatchObject({ estado: 'sin_medicion', razon: 'sin_muestras_vivas' });
    expect(celda(mapa, 'codigo', 'vivo')).toMatchObject({ x: 5, n: 6 });
    expect(celda(mapa, 'ocr', 'vivo')).toMatchObject({ estado: 'sin_medicion', texto: 'No calculable (n = 0)', razon: 'sin_muestras_vivas' });
    expect(celda(mapa, 'inyeccion', 'vivo')).toMatchObject({ x: 1, n: 10 });
    expect(celda(mapa, 'cobertura-real', 'vivo')).toMatchObject({ x: 7, n: 10, texto: '70,0 %' });
    expect(celda(mapa, 'fraude-sistema', 'vivo')).toMatchObject({ estado: 'no_aplica', razon: 'mide_la_decision' });
  });

  it('vista sin filas, con error o ausente; latencia total nula; con simulado no aplica', () => {
    const vistas = vivo(
      { v_latencias_etapas: [{ etapa: 'recaptura', total_p50_ms: null, total_p95_ms: 'x' }], v_integridad_cadena: [{ pct_integros: '100', expedientes: '3' }] },
      { v_metricas_guardrails: 'MET-ROL' },
    ).filter((v) => v.vista !== 'v_cobertura_metricas');
    const mapa = construirMapa(entradas({ vivo: listo(vistas) }));
    expect(celda(mapa, 'codigo', 'vivo').razon).toBe('sin_muestras_vivas');
    expect(celda(mapa, 'inyeccion', 'vivo')).toMatchObject({ razon: 'error_lectura' });
    expect(celda(mapa, 'inyeccion', 'vivo').detalle).toContain('MET-ROL');
    expect(celda(mapa, 'cobertura-real', 'vivo').razon).toBe('sin_muestras_vivas');
    expect(celda(mapa, 'latencia-p50', 'vivo').razon).toBe('sin_muestras_vivas');
    expect(celda(mapa, 'latencia-p95', 'vivo').razon).toBe('sin_muestras_vivas');
    expect(celda(mapa, 'integridad', 'vivo')).toMatchObject({ x: 3, n: 3 });
    expect(celda(construirMapa(entradas({ origen: 'simulado' })), 'integridad', 'vivo')).toMatchObject({ estado: 'no_aplica', razon: 'solo_real' });
    expect(celda(construirMapa(entradas({ vivo: { estado: 'error', codigo: 'MET-RED' } })), 'ocr', 'vivo').detalle).toContain('MET-RED');
    expect(celda(construirMapa(entradas({ vivo: PENDIENTE })), 'ocr', 'vivo').estado).toBe('pendiente');
  });
});

describe('mapa-evidencia.logica — Meta', () => {
  it('meta publicada: objetivo y comparación con la primera columna medida (Benchmark, Base en vivo, Producción)', () => {
    const mapa = construirMapa(entradas());
    const meta = celda(mapa, 'integridad', 'meta');
    expect(meta).toMatchObject({ estado: 'medido', texto: 'Meta ≥ 100,0 %', estadoMeta: 'cumple', detalle: 'Cumple la meta con Benchmark', procedencia: 'modelo-datos.md' });
    const soloVivo = construirMapa(entradas({ benchmark: listo(BENCH_VACIO) }));
    expect(celda(soloVivo, 'integridad', 'meta').detalle).toBe('Cumple la meta con Base en vivo');
    expect(celda(soloVivo, 'codigo', 'meta')).toMatchObject({ estado: 'sin_medicion', texto: 'Sin meta', razon: 'sin_meta', estadoMeta: 'sin_meta' });
  });

  it('metas de fraude por categoría y de latencia total (total o etapa total); sin valor que comparar → sin dato', () => {
    const conMetas = metas([
      { familia: 'fraude', metrica: 'f1', dimension_tipo: 'categoria', dimension_valor: 'recaptura', objetivo: 0.9, sentido: 'mayor_mejor', fuente: null },
      { familia: 'latencia', metrica: 'p95_ms', dimension_tipo: 'etapa', dimension_valor: 'total', objetivo: 5000, sentido: 'menor_mejor', fuente: null },
      { familia: 'ocr', metrica: 'exactitud', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 0.9, sentido: 'mayor_mejor', fuente: null },
    ]);
    const mapa = construirMapa(entradas({ metas: listo(conMetas) }));
    expect(celda(mapa, 'fraude-recaptura', 'meta')).toMatchObject({ estadoMeta: 'no_cumple', procedencia: 'metas_reto' });
    expect(celda(mapa, 'latencia-p95', 'meta')).toMatchObject({ estadoMeta: 'cumple', unidad: 'ms', texto: 'Meta ≤ 5.000 ms' });
    const sinValor = construirMapa(entradas({ benchmark: listo(BENCH_VACIO), vivo: listo(vivo({})), metas: listo(conMetas) }));
    expect(celda(sinValor, 'ocr', 'meta')).toMatchObject({ estado: 'medido', estadoMeta: 'sin_dato', detalle: SIN_MEDICION_COMPARABLE });
    expect(metaDeFila('latencia-p95', conMetas.metas)?.dimension_tipo).toBe('etapa');
    expect(metaDeFila('fraude-sistema', conMetas.metas)).toBeNull();
    expect(metaDeFila('codigo', conMetas.metas)).toBeNull();
  });

  it('la meta nunca se compara con un detector en sombra ni con la tasa de alerta de inyección de producción (A-02)', () => {
    const conMetas = metas([
      { familia: 'fraude', metrica: 'f1', dimension_tipo: 'categoria', dimension_valor: 'recaptura', objetivo: 0.5, sentido: 'mayor_mejor', fuente: null },
      { familia: 'guardrails', metrica: 'tasa_desviacion', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 0.5, sentido: 'menor_mejor', fuente: null },
    ]);
    const soloSombraYAlerta = construirMapa(
      entradas({
        benchmark: listo(BENCH_VACIO),
        vivo: listo(vivo({})),
        produccion: listo({ ...PRODUCCION, inyeccion: fraccion(1, 10) }),
        metas: listo(conMetas),
      }),
    );
    // Hay mediciones (sombra en Benchmark, alerta en Producción), pero ninguna es oficial de la misma métrica.
    expect(celda(soloSombraYAlerta, 'fraude-recaptura', 'benchmark')).toMatchObject({ estado: 'medido', chips: expect.arrayContaining(['sombra']) });
    expect(celda(soloSombraYAlerta, 'inyeccion', 'produccion')).toMatchObject({ estado: 'medido', valor: 0.1 });
    for (const fila of ['fraude-recaptura', 'inyeccion'] as const) {
      expect(celda(soloSombraYAlerta, fila, 'meta')).toMatchObject({ estado: 'medido', estadoMeta: 'sin_dato', detalle: SIN_MEDICION_COMPARABLE });
    }
    // Con una medición oficial en vivo, esa es la que se compara.
    const conVivo = construirMapa(
      entradas({
        benchmark: listo(BENCH_VACIO),
        vivo: listo(vivo({ v_metricas_guardrails: [{ muestras: 10, clasificaciones_desviadas: 9 }] })),
        produccion: listo({ ...PRODUCCION, inyeccion: fraccion(0, 10) }),
        metas: listo(conMetas),
      }),
    );
    expect(celda(conVivo, 'inyeccion', 'meta')).toMatchObject({ estadoMeta: 'no_cumple', detalle: 'No cumple la meta con Base en vivo' });
    expect(comparableConMeta('inyeccion', 'produccion', celda(conVivo, 'inyeccion', 'produccion'))).toBe(false);
    expect(comparableConMeta('codigo', 'produccion', celda(conVivo, 'codigo', 'produccion'))).toBe(true);
  });

  it('metas no válidas o sin leer', () => {
    const invalidas: MetasCargadas = { metas: null, version: 2, valida: false, errores: [], ausente: false };
    expect(celda(construirMapa(entradas({ metas: listo(invalidas) })), 'integridad', 'meta')).toMatchObject({ razon: 'metas_no_validas', estadoMeta: 'sin_meta' });
    expect(celda(construirMapa(entradas({ metas: { estado: 'error', codigo: 'MET-ROL' } })), 'integridad', 'meta').detalle).toContain('MET-ROL');
  });
});

describe('mapa-evidencia.logica — agregados y KPI', () => {
  it('filas con evidencia y cobertura de metas', () => {
    const mapa = construirMapa(entradas());
    expect(filasConEvidencia(mapa)).toBe(12);
    expect(coberturaMetas(mapa)).toEqual({ conMeta: 1, total: 11 });
    expect(mapaPendiente(mapa)).toBe(false);
    expect(filasConEvidencia(construirMapa(entradas({ benchmark: listo(BENCH_VACIO), sombra: listo(SOMBRA_VACIA), produccion: listo({ ...PRODUCCION, sospecha: null, codigo: null }), vivo: listo(vivo({})) })))).toBe(0);
  });

  it('KPI del piloto real: integridad en vivo, sospecha de producción, código del benchmark, latencia, evidencia y sombra', () => {
    const mapa = construirMapa(entradas());
    const kpis = kpisResumen(mapa, listo(SOMBRA_COMPLETA));
    const [integridad, sospecha, codigo, latencia, evidencia, sombra] = kpis;
    expect(integridad).toMatchObject({ valor: '100,0 %', fuente: 'Base en vivo · En vivo', meta: { estado: 'cumple' }, pendiente: false, chips: ['n_pequeno'] });
    expect(integridad!.meta!.texto).toBe('Meta ≥ 100,0 % · Cumple la meta');
    expect(sospecha).toMatchObject({ valor: 'F1 80,0 %', meta: null });
    expect(sospecha!.fuente).toMatch(/^Producción · /);
    expect(codigo).toMatchObject({ valor: '85,7 %', meta: { estado: 'sin_meta', texto: 'Sin meta' } });
    expect(latencia).toMatchObject({ valor: '4,2 s' });
    expect(evidencia).toMatchObject({ valor: '12 de 12', pendiente: false });
    expect(sombra).toMatchObject({ valor: '3 de 3', chips: ['sombra'] });
  });

  it('KPI sin medición, con una fuente prioritaria cargando o con la sombra en error', () => {
    const sinNada = construirMapa(entradas({ benchmark: listo(BENCH_VACIO), produccion: listo({ ...PRODUCCION, sospecha: null, codigo: null }), vivo: listo(vivo({})) }));
    const kpis = kpisResumen(sinNada, { estado: 'error', codigo: 'MET-ROL' });
    expect(kpis[0]).toMatchObject({ valor: 'Sin medición', detalle: EXPLICACION_RAZON.sin_muestras_vivas, meta: { estado: 'sin_dato' } });
    expect(kpis[1]).toMatchObject({ valor: 'Sin medición', meta: null });
    expect(kpis[5]).toMatchObject({ valor: 'Sin medición', pendiente: false });
    expect(kpis[5]!.detalle).toContain('MET-ROL');
    // Lecturas de sombra fallidas: nunca «0 de 3» (A-10).
    const todasFallan: SombraCargada = {
      recaptura: { estado: 'error', codigo: 'MET-RED', mensaje: 'x' },
      ia_generada: { estado: 'error', codigo: 'MET-CONTRATO', mensaje: 'x' },
      splicing: { estado: 'vacio' },
      excluidos: [],
    };
    const [, , , , , sinLectura] = kpisResumen(construirMapa(entradas()), listo(todasFallan));
    expect(sinLectura).toMatchObject({ valor: 'Sin lectura', chips: [], pendiente: false });
    expect(sinLectura!.detalle).toBe('No se pudo leer: Recaptura de pantalla (MET-RED), Imagen generada por IA (MET-CONTRATO).');
    const [, , , , , parcial] = kpisResumen(construirMapa(entradas()), listo({ ...SOMBRA_COMPLETA, splicing: { estado: 'error', codigo: 'MET-RED', mensaje: 'x' } }));
    expect(parcial).toMatchObject({ valor: '2 de 3', chips: ['sombra'] });
    expect(parcial!.detalle).toContain('No se pudo leer: Edición por empalme (splicing) (MET-RED).');
    const [, , , , , vacia] = kpisResumen(construirMapa(entradas()), listo(SOMBRA_VACIA));
    expect(vacia).toMatchObject({ valor: '0 de 3', detalle: 'Recaptura, generada por IA y splicing: se evalúan sin decidir nada.' });
    const cargando = kpisResumen(construirMapa(entradas({ vivo: PENDIENTE })), listo(SOMBRA_COMPLETA));
    expect(cargando[0]!.pendiente).toBe(true);
    expect(cargando[4]!.pendiente).toBe(true);
  });
});
