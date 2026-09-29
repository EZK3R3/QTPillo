import continuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';

import { formatearCelda } from '../../../../compartido/graficas/tabla-datos.component';
import {
  COLUMNAS_TRIAGE,
  GRUPOS_TRIAGE,
  OPACIDAD_ZONA_DESCARTE,
  SIN_COSTO,
  costoTotal,
  datosPlaca,
  etiquetaTramo,
  filasCodigoPorFuente,
  filasCosto,
  filasEtapas,
  filasGuardrails,
  filasIntervalosEtapas,
  filasSenales,
  filasSospecha,
  filasTriage,
  grupoTriage,
  matrizCodigos,
  opcionTriage,
  resumenTriage,
  celdaConTasa,
  textoConTasa,
  textoUmbral,
  textoUsd,
  tramoDe,
  tramosTriage,
} from './produccion-continua.logica';
import { sospechaDesdeTriage } from './produccion.logica';
import { umbralesVigentes } from './simulador.logica';

const D = continuaValida.value as unknown as MetricasEvaluacionContinuaV1;
const ESTILO = { contexto: 'gris', texto: 'texto', zona: 'hundido' };

interface SerieOpcion {
  name: string;
  stack: string;
  data: ([number, number] | { value: [number, number]; itemStyle: { borderRadius: number[] } })[];
  barMaxWidth?: number;
  itemStyle?: { color?: string; borderRadius?: unknown };
  markLine?: { data: { xAxis: number; name: string; lineStyle: { type: string } }[] };
  markArea?: { itemStyle: { color: string; opacity: number }; data: [{ xAxis: number; name: string }, { xAxis: number }][] };
}

describe('produccion-continua — triage', () => {
  it('grupos por resultado en orden fijo: aprobado, rechazo por manipulación, otra decisión, pendiente y automático', () => {
    expect(GRUPOS_TRIAGE.map((g) => g.id)).toEqual(['aprobado', 'rechazo_fraude', 'otra_decision', 'pendiente', 'automatico']);
    expect(grupoTriage({ resultado: 'aprobado', motivo: null })).toBe('aprobado');
    expect(grupoTriage({ resultado: 'rechazado', motivo: 'fraude_sospechado' })).toBe('rechazo_fraude');
    expect(grupoTriage({ resultado: 'rechazado', motivo: 'no_es_infraccion' })).toBe('otra_decision');
    expect(grupoTriage({ resultado: 'devuelto', motivo: 'evidencia_insuficiente' })).toBe('otra_decision');
    expect(grupoTriage({ resultado: 'duplicado_humano', motivo: null })).toBe('otra_decision');
    expect(grupoTriage({ resultado: 'en_espera', motivo: null })).toBe('pendiente');
    expect(grupoTriage({ resultado: 'en_proceso', motivo: null })).toBe('pendiente');
    expect(grupoTriage({ resultado: 'descartado_ia', motivo: null })).toBe('automatico');
    expect(grupoTriage({ resultado: 'duplicado_ia', motivo: null })).toBe('automatico');
  });

  it('tramos de 5 puntos; el último incluye el 100', () => {
    expect([0, 4, 5, 44, 99, 100].map(tramoDe)).toEqual([0, 0, 1, 8, 19, 19]);
    expect(etiquetaTramo(0)).toBe('0–4');
    expect(etiquetaTramo(8)).toBe('40–44');
    expect(etiquetaTramo(19)).toBe('95–100');
    const tramos = tramosTriage(D.triage);
    expect(tramos).toHaveLength(20);
    expect(tramos.reduce((s, t) => s + t.total, 0)).toBe(18);
    expect(tramos[8]).toMatchObject({ etiqueta: '40–44', total: 1, porGrupo: { rechazo_fraude: 1 } });
  });

  it('la tabla lista solo los tramos con reportes y cada grupo en su columna', () => {
    const filas = filasTriage(D.triage);
    expect(filas.map((f) => f['tramo'])).toEqual(['10–14', '30–34', '35–39', '40–44', '45–49', '50–54', '55–59', '60–64', '65–69', '70–74', '75–79', '80–84', '85–89']);
    expect(filas[0]).toMatchObject({ automatico: 2, total: 2 });
    expect(filas.find((f) => f['tramo'] === '60–64')).toMatchObject({ aprobado: 2, total: 2 });
    expect(filas.find((f) => f['tramo'] === '65–69')).toMatchObject({ otra_decision: 1 });
    expect(COLUMNAS_TRIAGE.map((c) => c.clave)).toEqual(['tramo', ...GRUPOS_TRIAGE.map((g) => g.id), 'total']);
  });

  it('histograma apilado sobre eje numérico 0..100 con umbral vigente continuo, simulado discontinuo y zona de descarte', () => {
    const vigente = umbralesVigentes(D.umbrales)!;
    const opcion = opcionTriage(D.triage, vigente, { bajo: 50, alto: 70 }, ESTILO) as { xAxis: { type: string; min: number; max: number }; series: SerieOpcion[] };
    expect(opcion.xAxis).toMatchObject({ type: 'value', min: 0, max: 100 });
    expect(opcion.series.map((s) => s.name)).toEqual(GRUPOS_TRIAGE.map((g) => g.etiqueta));
    expect(opcion.series.every((s) => s.stack === 'triage')).toBe(true);
    expect(opcion.series[0]!.data[8]).toEqual([42.5, 0]);
    // A-14: la esquina de 4 px solo en el extremo de la pila (el último grupo no nulo del tramo).
    expect(opcion.series[1]!.data[8]).toEqual({ value: [42.5, 1], itemStyle: { borderRadius: [4, 4, 0, 0] } });
    expect(opcion.series[4]!.data[2]).toEqual({ value: [12.5, 2], itemStyle: { borderRadius: [4, 4, 0, 0] } });
    expect(opcion.series[0]!.data[0]).toEqual([2.5, 0]);
    // Tramo 14 (70–74): aprobados arriba de la pila, sin nada más encima.
    expect(opcion.series[0]!.data[14]).toEqual({ value: [72.5, 3], itemStyle: { borderRadius: [4, 4, 0, 0] } });
    // Ninguna serie lleva la esquina en todos sus tramos, y ningún tramo vacío la lleva.
    expect(opcion.series.every((s) => s.itemStyle?.borderRadius === undefined && s.barMaxWidth === 24)).toBe(true);
    const conEsquina = opcion.series.flatMap((s) => s.data.filter((d) => !Array.isArray(d)));
    expect(conEsquina).toHaveLength(tramosTriage(D.triage).filter((t) => t.total > 0).length);
    // La serie automática va en el gris de contexto; las demás toman la paleta categórica en orden.
    expect(opcion.series[4]!.itemStyle?.color).toBe('gris');
    expect(opcion.series[0]!.itemStyle?.color).toBeUndefined();
    const lineas = opcion.series[0]!.markLine!.data;
    expect(lineas.map((l) => [l.name, l.xAxis, l.lineStyle.type])).toEqual([
      ['Bajo vigente 40', 40, 'solid'],
      ['Alto vigente 70', 70, 'solid'],
      ['Bajo simulado 50', 50, 'dashed'],
    ]);
    const zona = opcion.series[0]!.markArea!;
    expect(zona.itemStyle).toEqual({ color: 'hundido', opacity: OPACIDAD_ZONA_DESCARTE });
    expect(zona.data[0]![1].xAxis).toBe(50);
    expect(opcion.series[1]!.markLine).toBeUndefined();
  });

  it('sin umbrales ni simulación: sin líneas ni zona; sin el markArea registrado o con bajo 0 no hay zona', () => {
    const sinNada = opcionTriage([], null, null, ESTILO) as { series: SerieOpcion[] };
    expect(sinNada.series[0]!.markLine).toBeUndefined();
    expect(sinNada.series[0]!.markArea).toBeUndefined();
    const sinRegistrar = opcionTriage(D.triage, umbralesVigentes(D.umbrales), { bajo: 50, alto: 70 }, ESTILO, false) as { series: SerieOpcion[] };
    expect(sinRegistrar.series[0]!.markArea).toBeUndefined();
    expect(sinRegistrar.series[0]!.markLine).toBeDefined();
    const alto = opcionTriage(D.triage, umbralesVigentes(D.umbrales), { bajo: 0, alto: 80 }, ESTILO) as { series: SerieOpcion[] };
    expect(alto.series[0]!.markArea).toBeUndefined();
    expect(alto.series[0]!.markLine!.data.map((l) => l.name)).toEqual(['Bajo vigente 40', 'Alto vigente 70', 'Bajo simulado 0', 'Alto simulado 80']);
  });

  it('resumen en texto con el total y los umbrales; umbral con decimales solo si el perfil los tiene', () => {
    expect(resumenTriage(D.triage, umbralesVigentes(D.umbrales), { bajo: 45, alto: 70 })).toBe(
      'Histograma del score vigente de 18 reportes en tramos de 5 puntos, apilado por resultado; umbrales vigentes: bajo 40 y alto 70; simulados: bajo 45 y alto 70.',
    );
    expect(resumenTriage([], null, null)).toBe('Histograma del score vigente de 0 reportes en tramos de 5 puntos, apilado por resultado.');
    expect(textoUmbral(40)).toBe('40');
    expect(textoUmbral(40.5)).toBe('40,5');
  });
});

describe('produccion-continua — sospecha, código y etapas', () => {
  it('precisión (g1) y recall (g2) con su IC de Wilson y x de n en el texto', () => {
    const [precision, recall] = filasSospecha(sospechaDesdeTriage(D.triage)!);
    expect(precision).toMatchObject({ clave: 'precision', marcas: [{ serie: 0, punto: 0.4 }] });
    expect(precision!.texto).toMatch(/^40,0 % \(IC 95 %: .+–.+\) · 2 de 5 · n pequeño$/);
    expect(recall).toMatchObject({ clave: 'recall', marcas: [{ serie: 1, punto: 1, hasta: 1 }] });
    const vacia = filasSospecha({ ...sospechaDesdeTriage(D.triage)!, precision: { x: 0, n: 0, valor: null, ic95: null, nPequeno: false, texto: 'No calculable (n = 0)' } });
    expect(vacia[0]).toMatchObject({ marcas: [{ punto: null, desde: null, hasta: null }], texto: 'No calculable (n = 0)' });
  });

  it('matriz propuesto × confirmado con «Sin propuesta» al final; sin pares, null', () => {
    const m = matrizCodigos(D.clasificacion)!;
    expect(m.filas.map((f) => f.etiqueta)).toEqual(['C.02', 'C.14', 'Sin propuesta']);
    expect(m.columnas.map((c) => c.clave)).toEqual(['C.02', 'C.03', 'C.14', 'C.24']);
    expect(m.valores).toEqual([
      [3, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ]);
    expect(matrizCodigos({ aprobaciones: 0, pares: [] })).toBeNull();
  });

  it('exactitud por fuente; «Sin propuesta a la vista» al final y sin exactitud', () => {
    const filas = filasCodigoPorFuente(D.clasificacion);
    expect(filas.map((f) => f['fuente'])).toEqual(['Regla consultada', 'Análisis de imagen', 'Sin propuesta a la vista']);
    expect(filas[1]).toMatchObject({ aprobaciones: 4, coinciden: 3 });
    expect(filas[1]!['exactitud']).toMatch(/^75,0 % .* · 3 de 4 · n pequeño$/);
    expect(filas[2]).toMatchObject({ aprobaciones: 1, coinciden: null, exactitud: 'No aplica' });
  });

  it('mancuernas p50–p95 por etapa en su orden y el análisis completo al final; sin ejecuciones correctas, sin marcas', () => {
    const filas = filasIntervalosEtapas(D.etapas, D.total);
    expect(filas.map((f) => f.clave)).toEqual(['integridad', 'exif_gps', 'recaptura', 'ocr_placa', 'runt', 'clasificacion_vlm', 'score', 'total']);
    expect(filas[2]).toMatchObject({ etiqueta: 'Recaptura de pantalla', marcas: [{ serie: 0, punto: 820, desde: 820, hasta: 1460 }, { punto: 1460, hueco: true }] });
    expect(filas[2]!.texto).toBe('p50 820 ms · p95 1,5 s · 6 de 18 correctas');
    expect(filas[4]).toMatchObject({ marcas: [], texto: 'Sin ejecuciones correctas · 0 de 18 correctas' });
    expect(filas.at(-1)).toMatchObject({ etiqueta: 'Análisis completo', texto: 'p50 9,1 s · p95 17,9 s · 18 análisis' });
    const soloP50 = filasIntervalosEtapas([{ ...D.etapas[0]!, p95_ms: null }], { corridas: 0, p50_ms: null, p95_ms: null });
    expect(soloP50).toHaveLength(1);
    expect(soloP50[0]).toMatchObject({ marcas: [{ punto: 42, desde: 42, hasta: 42 }], texto: 'p50 42 ms · 18 de 18 correctas' });
  });

  it('tabla de etapas con omisiones por motivo', () => {
    const filas = filasEtapas(D.etapas);
    expect(filas[2]).toMatchObject({ etapa: 'Recaptura de pantalla', ok: 6, omitidas: 12, p50: 820, p95: 1460, omisiones: 'Sin sospecha previa: 12' });
    expect(filas[0]!['omisiones']).toBe('—');
    expect(filas.find((f) => f['etapa'] === 'Consulta RUNT')).toMatchObject({ p50: null, p95: null });
    expect(formatearCelda(filas[2]!['p50'], 'ms')).toBe('820 ms');
  });
});

describe('produccion-continua — señales, guardrails, costo y placa', () => {
  it('señales por familia y clave, con la política efectiva, las mediciones en sombra y los puntajes por grupo', () => {
    const filas = filasSenales(D.senales);
    // Familias por su nombre: Edición, Huella del cliente, IA generada, Metadatos, Recaptura.
    expect(filas.map((f) => f['clave'])).toEqual(['trufor_prob', 'hash_coincide', 'ia_generada_prob', 'exif_consistente', 'moire_fft']);
    const exif = filas.find((f) => f['clave'] === 'exif_consistente')!;
    expect(exif).toMatchObject({ familia: 'Metadatos', politica: 'Degradante', sombra: 0, vetos: 1, p50: '74,5', aprobados: '6 · 82,0', rechazados: '2 · 41,5' });
    const trufor = filas.find((f) => f['clave'] === 'trufor_prob')!;
    expect(trufor).toMatchObject({ p50: '—', aprobados: '0 · —' });
    expect(filasSenales([{ ...D.senales[0]!, mediciones: 30 }])[0]!['sombra']).toBe(10);
  });

  it('guardrails por fuente como x de n con su tasa', () => {
    const [vlm] = filasGuardrails(D.guardrails);
    expect(vlm).toMatchObject({
      fuente: 'Análisis de imagen',
      clasificaciones: 14,
      esquema: '100,0 % (14 de 14; IC 95 %: 78,5–100,0 %) · n pequeño',
      texto: '21,4 % (3 de 14; IC 95 %: 7,6–47,6 %) · n pequeño',
      catalogo: '7,1 % (1 de 14; IC 95 %: 1,3–31,5 %) · n pequeño',
    });
    expect(textoConTasa(0, 0)).toBe('0 de 0');
    expect(celdaConTasa(0, 0)).toBe('0 de 0');
    expect(celdaConTasa(30, 40)).toBe('75,0 % (30 de 40; IC 95 %: 59,8–85,8 %)');
  });

  it('costo por componente; «Sin costo registrado» cuando ninguna llamada lo registra', () => {
    const filas = filasCosto(D.costo);
    expect(filas.map((f) => f['usd'])).toEqual(['US$ 0,0567', 'US$ 0,0213', SIN_COSTO]);
    expect(filas[0]).toMatchObject({ componente: 'Análisis de imagen (VLM)', llamadas: 15, entrada: 41250 });
    expect(costoTotal(D.costo)).toBeCloseTo(0.078, 10);
    expect(costoTotal({ corridas: 3, componentes: [{ ...D.costo.componentes[2]! }] })).toBeNull();
    expect(textoUsd(null)).toBe(SIN_COSTO);
  });

  it('lectura de placa en conteos (nunca la placa) con la tasa de lectura', () => {
    const datos = datosPlaca(D.placa);
    expect(datos.find((d) => d.clave === 'obtenidas')).toMatchObject({ valor: '81,3 % (13 de 16; IC 95 %: 57,0–93,4 %)', nPequeno: true });
    expect(datosPlaca({ ...D.placa, intentadas: 0, obtenidas: 0 }).find((d) => d.clave === 'obtenidas')).toMatchObject({ valor: '0 de 0', nPequeno: false });
    expect(datos.find((d) => d.clave === 'confianza')?.valor).toBe('0,87 · 13 lecturas');
    expect(datosPlaca({ ...D.placa, confianza_p50: null }).find((d) => d.clave === 'confianza')?.valor).toBe('Sin lecturas con confianza');
    expect(JSON.stringify(datos)).not.toMatch(/[A-Z]{3}[0-9]{2}[0-9A-Z]/);
  });
});
