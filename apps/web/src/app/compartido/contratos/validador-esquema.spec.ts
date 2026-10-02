import retroalimentacionSolicitudValido from '@contratos/examples/retroalimentacion_solicitud.v1.valido.json';
import retroalimentacionSolicitudInvalido from '@contratos/examples/retroalimentacion_solicitud.v1.invalido.json';
import retroalimentacionExpedienteValido from '@contratos/examples/retroalimentacion_expediente.v1.valido.json';
import retroalimentacionExpedienteInvalido from '@contratos/examples/retroalimentacion_expediente.v1.invalido.json';
import metricasRetroalimentacionValido from '@contratos/examples/metricas_retroalimentacion.v1.valido.json';
import metricasRetroalimentacionInvalido from '@contratos/examples/metricas_retroalimentacion.v1.invalido.json';
import casosParecidosValido from '@contratos/examples/casos_parecidos.v1.valido.json';
import casosParecidosInvalido from '@contratos/examples/casos_parecidos.v1.invalido.json';
import fichaIntegradaValida from '@contratos/examples/ficha_integrada.v1.valido.json';
import fichaIntegradaInvalida from '@contratos/examples/ficha_integrada.v1.invalido.json';
import preferenciaEntrenamientoValido from '@contratos/examples/preferencia_entrenamiento.v1.valido.json';
import preferenciaEntrenamientoInvalido from '@contratos/examples/preferencia_entrenamiento.v1.invalido.json';
import metricasConcordanciaEvaluadorValido from '@contratos/examples/metricas_concordancia_evaluador.v1.valido.json';
import metricasConcordanciaEvaluadorInvalido from '@contratos/examples/metricas_concordancia_evaluador.v1.invalido.json';
import type { OutputUnit } from '@cfworker/json-schema';
import decisionRegistradaInvalida from '@contratos/examples/decision_registrada.v1.invalido.json';
import decisionRegistradaValida from '@contratos/examples/decision_registrada.v1.valido.json';
import datasetLimitesInvalido from '@contratos/examples/dataset_limites.v1.invalido.json';
import datasetLimitesValido from '@contratos/examples/dataset_limites.v1.valido.json';
import corridaInvalida from '@contratos/examples/evaluacion_corrida.v1.invalido.json';
import corridaValida from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import limitesIngestaInvalido from '@contratos/examples/limites_ingesta.v1.invalido.json';
import limitesIngestaValido from '@contratos/examples/limites_ingesta.v1.valido.json';
import mapaCalorInvalido from '@contratos/examples/mapa_calor.v1.invalido.json';
import mapaCalorValido from '@contratos/examples/mapa_calor.v1.valido.json';
import metasInvalidas from '@contratos/examples/metas_reto.v1.invalido.json';
import metasValidas from '@contratos/examples/metas_reto.v1.valido.json';
import urlEvidenciaInvalida from '@contratos/examples/url_evidencia.v1.invalido.json';
import urlEvidenciaValida from '@contratos/examples/url_evidencia.v1.valido.json';
import decisionIntegracionInvalida from '@contratos/examples/decision_integracion.v1.invalido.json';
import decisionIntegracionValida from '@contratos/examples/decision_integracion.v1.valido.json';
import estadisticasIntegracionInvalidas from '@contratos/examples/estadisticas_integracion.v1.invalido.json';
import estadisticasIntegracionValidas from '@contratos/examples/estadisticas_integracion.v1.valido.json';
import expedienteIntegracionInvalido from '@contratos/examples/expediente_integracion.v1.invalido.json';
import expedienteIntegracionValido from '@contratos/examples/expediente_integracion.v1.valido.json';
import integracionDemoInvalido from '@contratos/examples/integracion_demo.v1.invalido.json';
import integracionDemoValido from '@contratos/examples/integracion_demo.v1.valido.json';
import listadoReportesInvalido from '@contratos/examples/listado_reportes.v1.invalido.json';
import listadoReportesValido from '@contratos/examples/listado_reportes.v1.valido.json';
import verificacionExpedienteInvalida from '@contratos/examples/verificacion_expediente.v1.invalido.json';
import verificacionExpedienteValida from '@contratos/examples/verificacion_expediente.v1.valido.json';
import estadisticasPublicasInvalidas from '@contratos/examples/estadisticas_publicas.v1.invalido.json';
import estadisticasPublicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import metricasContinuaInvalida from '@contratos/examples/metricas_evaluacion_continua.v1.invalido.json';
import metricasContinuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import metricasOperacionInvalida from '@contratos/examples/metricas_operacion.v1.invalido.json';
import metricasOperacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import metricasUsoInvalida from '@contratos/examples/metricas_uso.v1.invalido.json';
import metricasUsoValida from '@contratos/examples/metricas_uso.v1.valido.json';
import metricasImpactoInvalida from '@contratos/examples/metricas_impacto.v1.invalido.json';
import metricasImpactoValida from '@contratos/examples/metricas_impacto.v1.valido.json';
import detalleTerritorialInvalido from '@contratos/examples/detalle_territorial.v1.invalido.json';
import detalleTerritorialValido from '@contratos/examples/detalle_territorial.v1.valido.json';
import mapaTerritorialInvalido from '@contratos/examples/mapa_territorial.v1.invalido.json';
import mapaTerritorialValido from '@contratos/examples/mapa_territorial.v1.valido.json';
import resumenTerritorialInvalido from '@contratos/examples/resumen_territorial.v1.invalido.json';
import resumenTerritorialValido from '@contratos/examples/resumen_territorial.v1.valido.json';
import territoriosGeojsonInvalido from '@contratos/examples/territorios_geojson.v1.invalido.json';
import territoriosGeojsonValido from '@contratos/examples/territorios_geojson.v1.valido.json';
import recapturaSombraInvalida from '@contratos/examples/evaluacion_corrida_recaptura_shadow.v1.invalido.json';
import recapturaSombraValida from '@contratos/examples/evaluacion_corrida_recaptura_shadow.v1.valido.json';
import type { Schema } from '@cfworker/json-schema';
import { vi } from 'vitest';

import {
  MAXIMO_ERRORES,
  NOMBRES_ESQUEMA,
  cargarEsquema,
  cargarEsquemaConDependencias,
  extraerFragmento,
  memorizarPorEsquema,
  traducirErrores,
  validadorDe,
  validadorDeFragmento,
  validarContraEsquema,
  validarFragmento,
  type NombreEsquema,
} from './validador-esquema';

describe('validarContraEsquema', () => {
  it('valida la retroalimentación, los casos parecidos, la preferencia de entrenamiento, las métricas nuevas y la ficha integrada con sus ejemplos', async () => {
    const casos: readonly [NombreEsquema, unknown, unknown][] = [
      ['retroalimentacion_solicitud.v1', retroalimentacionSolicitudValido.value, retroalimentacionSolicitudInvalido.value],
      ['retroalimentacion_expediente.v1', retroalimentacionExpedienteValido.value, retroalimentacionExpedienteInvalido.value],
      ['metricas_retroalimentacion.v1', metricasRetroalimentacionValido.value, metricasRetroalimentacionInvalido.value],
      ['casos_parecidos.v1', casosParecidosValido.value, casosParecidosInvalido.value],
      ['preferencia_entrenamiento.v1', preferenciaEntrenamientoValido.value, preferenciaEntrenamientoInvalido.value],
      ['metricas_concordancia_evaluador.v1', metricasConcordanciaEvaluadorValido.value, metricasConcordanciaEvaluadorInvalido.value],
      ['ficha_integrada.v1', fichaIntegradaValida.value, fichaIntegradaInvalida.value],
    ];
    for (const [nombre, valido, invalido] of casos) {
      expect((await validarContraEsquema(nombre, valido)).valido, nombre).toBe(true);
      expect((await validarContraEsquema(nombre, invalido)).valido, nombre).toBe(false);
    }
  });

  it('conoce exactamente los 34 esquemas que la web valida en el navegador', () => {
    expect([...NOMBRES_ESQUEMA].sort()).toEqual(
      [
        'decision_integracion.v1',
        'dataset_limites.v1',
        'decision_registrada.v1',
        'estadisticas_integracion.v1',
        'estadisticas_publicas.v1',
        'evaluacion_corrida.v1',
        'expediente_integracion.v1',
        'integracion_demo.v1',
        'limites_captura.v1',
        'limites_ingesta.v1',
        'listado_reportes.v1',
        'mapa_calor.v1',
        'metas_reto.v1',
        'metricas_operacion.v1',
        'metricas_evaluacion_continua.v1',
        'metricas_uso.v1',
        'metricas_impacto.v1',
        'pesos_senales.v2',
        'pipeline.v1',
        'umbrales_score.v1',
        'umbrales_senales.v1',
        'url_evidencia.v1',
        'verificacion_expediente.v1',
        'territorios_geojson.v1',
        'mapa_territorial.v1',
        'detalle_territorial.v1',
        'resumen_territorial.v1',
        'retroalimentacion_solicitud.v1',
        'retroalimentacion_expediente.v1',
        'metricas_retroalimentacion.v1',
        'casos_parecidos.v1',
        'preferencia_entrenamiento.v1',
        'metricas_concordancia_evaluador.v1',
        'neurocnt_casos_referencia.v1',
        'ficha_integrada.v1',
      ].sort(),
    );
  });

  it('valida las salidas de metricas_operacion, metricas_uso y estadisticas_publicas con sus ejemplos válidos e inválidos', async () => {
    const casos: readonly [NombreEsquema, unknown, unknown][] = [
      ['metricas_operacion.v1', metricasOperacionValida.value, metricasOperacionInvalida.value],
      ['metricas_evaluacion_continua.v1', metricasContinuaValida.value, metricasContinuaInvalida.value],
      ['metricas_uso.v1', metricasUsoValida.value, metricasUsoInvalida.value],
      ['metricas_impacto.v1', metricasImpactoValida.value, metricasImpactoInvalida.value],
      ['estadisticas_publicas.v1', estadisticasPublicasValidas.value, estadisticasPublicasInvalidas.value],
    ];
    for (const [nombre, valido, invalido] of casos) {
      expect(await validarContraEsquema(nombre, valido), nombre).toEqual({ valido: true, errores: [] });
      expect((await validarContraEsquema(nombre, invalido)).valido, nombre).toBe(false);
    }
    // Rutas de los motivos declarados en los ejemplos inválidos: sin identificadores ni score, cifras publicadas ≥ 5.
    const operacion = (await validarContraEsquema('metricas_operacion.v1', metricasOperacionInvalida.value)).errores.map((e) => e.ruta);
    expect(operacion).toEqual(expect.arrayContaining(['/origen', '/reporte_ids', '/ciudad_id']));
    const uso = (await validarContraEsquema('metricas_uso.v1', metricasUsoInvalida.value)).errores.map((e) => e.ruta);
    expect(uso).toEqual(expect.arrayContaining(['/visitantes_unicos', '/visitas/por_plataforma/windows']));
    const impacto = (await validarContraEsquema('metricas_impacto.v1', metricasImpactoInvalida.value)).errores.map((e) => e.ruta);
    expect(impacto).toEqual(expect.arrayContaining(['/k', '/ciudadania/tramos', '/decisiones/1/autor_id']));
    const publicas = (await validarContraEsquema('estadisticas_publicas.v1', estadisticasPublicasInvalidas.value)).errores.map((e) => e.ruta);
    expect(publicas).toEqual(expect.arrayContaining(['/k', '/score_promedio']));
  });

  it('valida los cuatro contratos del mapa territorial con sus ejemplos válidos e inválidos', async () => {
    const casos: readonly [NombreEsquema, unknown, unknown][] = [
      ['territorios_geojson.v1', territoriosGeojsonValido.value, territoriosGeojsonInvalido.value],
      ['mapa_territorial.v1', mapaTerritorialValido.value, mapaTerritorialInvalido.value],
      ['detalle_territorial.v1', detalleTerritorialValido.value, detalleTerritorialInvalido.value],
      ['resumen_territorial.v1', resumenTerritorialValido.value, resumenTerritorialInvalido.value],
    ];
    for (const [nombre, valido, invalido] of casos) {
      expect(await validarContraEsquema(nombre, valido), nombre).toEqual({ valido: true, errores: [] });
      expect((await validarContraEsquema(nombre, invalido)).valido, nombre).toBe(false);
    }
  });

  it('valida los seis contratos de integración con sus ejemplos válidos e inválidos', async () => {
    const casos: readonly [NombreEsquema, unknown, unknown][] = [
      ['integracion_demo.v1', integracionDemoValido.value, integracionDemoInvalido.value],
      ['expediente_integracion.v1', expedienteIntegracionValido.value, expedienteIntegracionInvalido.value],
      ['listado_reportes.v1', listadoReportesValido.value, listadoReportesInvalido.value],
      ['decision_integracion.v1', decisionIntegracionValida.value, decisionIntegracionInvalida.value],
      ['verificacion_expediente.v1', verificacionExpedienteValida.value, verificacionExpedienteInvalida.value],
      ['estadisticas_integracion.v1', estadisticasIntegracionValidas.value, estadisticasIntegracionInvalidas.value],
    ];
    for (const [nombre, valido, invalido] of casos) {
      expect(await validarContraEsquema(nombre, valido), nombre).toEqual({ valido: true, errores: [] });
      expect((await validarContraEsquema(nombre, invalido)).valido, nombre).toBe(false);
    }
  });

  it('valida las respuestas de la API de custodia url_evidencia.v1 y decision_registrada.v1 con sus ejemplos', async () => {
    expect(await validarContraEsquema('url_evidencia.v1', urlEvidenciaValida.value)).toEqual({ valido: true, errores: [] });
    expect(await validarContraEsquema('decision_registrada.v1', decisionRegistradaValida.value)).toEqual({ valido: true, errores: [] });

    const url = await validarContraEsquema('url_evidencia.v1', urlEvidenciaInvalida.value);
    expect(url.valido).toBe(false);
    expect(url.errores.map((e) => e.ruta)).toContain('/campo_ajeno');
    expect(url.errores.some((e) => e.ruta === '/' && /required property/.test(e.mensaje))).toBe(true);

    const decision = await validarContraEsquema('decision_registrada.v1', decisionRegistradaInvalida.value);
    expect(decision.valido).toBe(false);
    expect(decision.errores.map((e) => e.ruta)).toContain('/campo_ajeno');

    // Un estado de firma fuera del enum o un ttl fuera de {60, 300} se señalan en su propia ruta.
    const firmaRota = { ...decisionRegistradaValida.value, firma: { ...decisionRegistradaValida.value.firma, estado: 'rota' } };
    expect((await validarContraEsquema('decision_registrada.v1', firmaRota)).errores.map((e) => e.ruta)).toContain('/firma/estado');
    const ttlAjeno = { ...urlEvidenciaValida.value, ttl_segundos: 120 };
    expect((await validarContraEsquema('url_evidencia.v1', ttlAjeno)).errores.map((e) => e.ruta)).toContain('/ttl_segundos');
  });

  it('acepta los ejemplos válidos de packages/contracts', async () => {
    const casos: [NombreEsquema, unknown][] = [
      ['evaluacion_corrida.v1', corridaValida.value],
      ['metas_reto.v1', metasValidas.value],
      ['mapa_calor.v1', mapaCalorValido.value],
      ['limites_ingesta.v1', limitesIngestaValido.value],
      ['dataset_limites.v1', datasetLimitesValido.value],
    ];
    for (const [nombre, valor] of casos) {
      expect(await validarContraEsquema(nombre, valor)).toEqual({ valido: true, errores: [] });
    }
  });

  it('rechaza los ejemplos inválidos con la ruta JSON Pointer de cada error', async () => {
    const dataset = await validarContraEsquema('dataset_limites.v1', datasetLimitesInvalido.value);
    expect(dataset.valido).toBe(false);
    expect(dataset.errores.map((e) => e.ruta).sort()).toEqual(['/limite_bytes', '/ruta_local']);

    const corrida = await validarContraEsquema('evaluacion_corrida.v1', corridaInvalida.value);
    expect(corrida.valido).toBe(false);
    const rutasCorrida = corrida.errores.map((e) => e.ruta);
    expect(rutasCorrida).toContain('/version');
    expect(rutasCorrida).toContain('/origen_dato');
    expect(rutasCorrida).toContain('/dataset/hash');
    expect(rutasCorrida).toContain('/resultados/fraude/0/categoria');
    expect(rutasCorrida).toContain('/resultados/fraude/0/precision');
    expect(rutasCorrida).toContain('/reporte_id');
    expect(corrida.errores.find((e) => e.ruta === '/reporte_id')?.mensaje).toMatch(/additional properties/);
    // Solo hojas útiles: ni envoltorios («does not match schema») ni la marca «adicional» de propiedades declaradas.
    expect(corrida.errores.every((e) => !/does not match schema\.|False boolean schema|did not match schema/.test(e.mensaje))).toBe(true);
    expect(rutasCorrida.filter((r) => r === '/version')).toHaveLength(1);
    expect(corrida.errores.length).toBeLessThanOrEqual(12);

    const metas = await validarContraEsquema('metas_reto.v1', metasInvalidas.value);
    expect(metas.valido).toBe(false);
    expect(metas.errores.map((e) => e.ruta)).toEqual(expect.arrayContaining(['/metas/0/familia', '/metas/0/objetivo', '/metas/1/objetivo']));

    const mapa = await validarContraEsquema('mapa_calor.v1', mapaCalorInvalido.value);
    expect(mapa.errores.map((e) => e.ruta)).toEqual(expect.arrayContaining(['/version', '/k_minimo']));

    const limites = await validarContraEsquema('limites_ingesta.v1', limitesIngestaInvalido.value);
    expect(limites.errores.map((e) => e.ruta)).toEqual(expect.arrayContaining(['/ventana_minutos', '/max_por_autor']));
  });

  it('resuelve la referencia relativa senal_condicion.v1.json de pipeline.v1', async () => {
    const valido = {
      version: '1',
      etapas: ['hash', 'exif', 'forense'],
      compuertas: { forense: { cualquiera: [{ clave: 'score_parcial', operador: 'lte', valor: 40 }] } },
      minimo_senales: 6,
    };
    expect(await validarContraEsquema('pipeline.v1', valido)).toEqual({ valido: true, errores: [] });

    const invalido = { ...valido, compuertas: { forense: { cualquiera: [{ clave: 'score_parcial', operador: 'between', valor: 40 }] } } };
    const resultado = await validarContraEsquema('pipeline.v1', invalido);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.map((e) => e.ruta)).toContain('/compuertas/forense/cualquiera/0/operador');
  });

  it('valida umbrales, pesos y límites de captura con sus reglas de rango y tipo', async () => {
    expect((await validarContraEsquema('umbrales_score.v1', { umbral_bajo: 30, umbral_alto: 70 })).valido).toBe(true);
    expect((await validarContraEsquema('umbrales_score.v1', { umbral_bajo: 130, umbral_alto: 70 })).valido).toBe(false);
    expect(
      (await validarContraEsquema('limites_captura.v1', { max_bytes: 1_572_864, max_px_lado: 2048, max_fotos: 3, mime: ['image/jpeg'] })).valido,
    ).toBe(true);
    expect((await validarContraEsquema('limites_captura.v1', { max_bytes: 9_000_000, max_px_lado: 2048, max_fotos: 4, mime: [] })).valido).toBe(
      false,
    );
    expect((await validarContraEsquema('pesos_senales.v2', 'no es un objeto')).valido).toBe(false);
    expect((await validarContraEsquema('umbrales_senales.v1', null)).valido).toBe(false);
  });

  it('memoriza el validador por esquema y rechaza nombres desconocidos', async () => {
    const primero = await validadorDe('metas_reto.v1');
    const segundo = await validadorDe('metas_reto.v1');
    expect(segundo).toBe(primero);
    await expect(validadorDe('inexistente.v9' as NombreEsquema)).rejects.toThrow(/Esquema desconocido/);
  });

  it('entrega el mismo schema crudo en cargas repetidas y mantiene la validación intacta', async () => {
    const primero = await cargarEsquema('metas_reto.v1');
    const segundo = await cargarEsquema('metas_reto.v1');
    expect(segundo).toBe(primero);
    await expect(cargarEsquema('inexistente.v9' as NombreEsquema)).rejects.toThrow(/Esquema desconocido/);
    // La validación sigue siendo la misma que antes de exponer el schema crudo.
    expect(await validarContraEsquema('pipeline.v1', { version: '1', etapas: ['hash'], minimo_senales: 6 })).toEqual({ valido: true, errores: [] });
    expect((await validarContraEsquema('mapa_calor.v1', { version: 1, k_minimo: 0, extra: true })).errores.map((e) => e.ruta).sort()).toEqual([
      '/extra',
      '/k_minimo',
    ]);
  });

  it('expone el principal y las dependencias directas de pipeline.v1 (senal_condicion.v1.json)', async () => {
    const { principal, dependencias } = await cargarEsquemaConDependencias('pipeline.v1');
    expect((principal as { $id?: string }).$id).toContain('pipeline.v1.json');
    expect(dependencias).toHaveLength(1);
    expect((dependencias[0] as { $id?: string }).$id).toContain('senal_condicion.v1.json');

    const sinDependencias = await cargarEsquemaConDependencias('mapa_calor.v1');
    expect(sinDependencias.dependencias).toEqual([]);
  });

  it('rechaza como promesa un nombre desconocido o heredado de Object.prototype en las cuatro entradas públicas', async () => {
    for (const nombre of ['inexistente.v9', 'toString', 'constructor', '__proto__']) {
      const ajeno = nombre as NombreEsquema;
      const mensaje = `Esquema desconocido: ${nombre}`;
      await expect(cargarEsquema(ajeno), nombre).rejects.toThrow(mensaje);
      await expect(cargarEsquemaConDependencias(ajeno), nombre).rejects.toThrow(mensaje);
      await expect(validadorDe(ajeno), nombre).rejects.toThrow(mensaje);
      await expect(validarContraEsquema(ajeno, {}), nombre).rejects.toThrow(mensaje);
    }
  });

  it('comparte una sola carga entre llamadas simultáneas del mismo esquema', async () => {
    const validadores = [validadorDe('umbrales_score.v1'), validadorDe('umbrales_score.v1')];
    const esquemas = [cargarEsquema('umbrales_score.v1'), cargarEsquema('umbrales_score.v1')];
    expect(validadores[1]).toBe(validadores[0]);
    expect(esquemas[1]).toBe(esquemas[0]);
    await Promise.all([...validadores, ...esquemas]);
  });

  it('escapa ~ y / (RFC 6901) en la ruta de una propiedad no permitida y deja en la raíz la clave vacía', async () => {
    const conEscapes = await validarContraEsquema('mapa_calor.v1', { version: 1, k_minimo: 0, 'a~/b': true });
    expect(conEscapes.errores.map((e) => e.ruta)).toEqual(['/k_minimo', '/a~0~1b']);
    expect(conEscapes.errores[1]?.mensaje).toMatch(/^Property "a~\/b" does not match additional properties schema/);

    // «Property ""» no nombra ninguna propiedad: el error se conserva en la ubicación del objeto en vez de perderse.
    expect(await validarContraEsquema('mapa_calor.v1', { version: 1, k_minimo: 5, '': true })).toEqual({
      valido: false,
      errores: [{ ruta: '/', mensaje: expect.stringMatching(/^Property "" does not match additional properties schema/) }],
    });
  });
});

describe('memorizarPorEsquema', () => {
  type Crear = (nombre: NombreEsquema) => Promise<string>;

  it('memoriza por nombre: las llamadas simultáneas comparten la promesa pendiente y crear corre una sola vez', async () => {
    const memoria = new Map<NombreEsquema, Promise<string>>();
    const crear = vi.fn<Crear>(async (nombre) => `schema ${nombre}`);
    const primera = memorizarPorEsquema(memoria, 'mapa_calor.v1', crear);
    const segunda = memorizarPorEsquema(memoria, 'mapa_calor.v1', crear);
    expect(segunda).toBe(primera);
    expect(memoria.get('mapa_calor.v1')).toBe(primera);
    await expect(primera).resolves.toBe('schema mapa_calor.v1');
    expect(await memorizarPorEsquema(memoria, 'mapa_calor.v1', crear)).toBe('schema mapa_calor.v1');
    expect(await memorizarPorEsquema(memoria, 'metas_reto.v1', crear)).toBe('schema metas_reto.v1');
    expect(crear.mock.calls).toEqual([['mapa_calor.v1'], ['metas_reto.v1']]);
  });

  it('entrega el error a quien llama, olvida la entrada fallida y el siguiente intento vuelve a crear', async () => {
    const memoria = new Map<NombreEsquema, Promise<string>>();
    const falla = new Error('chunk no disponible');
    const crear = vi.fn<Crear>().mockRejectedValueOnce(falla).mockResolvedValue('schema');
    const primera = memorizarPorEsquema(memoria, 'pipeline.v1', crear);
    const simultanea = memorizarPorEsquema(memoria, 'pipeline.v1', crear);
    expect(simultanea).toBe(primera);
    await expect(primera).rejects.toBe(falla);
    expect(memoria.has('pipeline.v1')).toBe(false);

    const reintento = memorizarPorEsquema(memoria, 'pipeline.v1', crear);
    await expect(reintento).resolves.toBe('schema');
    expect(memoria.get('pipeline.v1')).toBe(reintento);
    expect(crear).toHaveBeenCalledTimes(2);
  });

  it('rechaza como promesa un nombre desconocido o heredado de Object.prototype sin llamar a crear ni tocar la memoria', async () => {
    const memoria = new Map<NombreEsquema, Promise<string>>();
    const crear = vi.fn<Crear>(async () => 'schema');
    for (const nombre of ['inexistente.v9', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      const resultado = memorizarPorEsquema(memoria, nombre as NombreEsquema, crear);
      expect(resultado, nombre).toBeInstanceOf(Promise);
      await expect(resultado, nombre).rejects.toThrow(`Esquema desconocido: ${nombre}`);
    }
    expect(crear).not.toHaveBeenCalled();
    expect(memoria.size).toBe(0);
  });
});

describe('traducirErrores', () => {
  const unidad = (instanceLocation: string, error: string): OutputUnit => ({
    keyword: 'type',
    keywordLocation: '#/properties',
    instanceLocation,
    error,
  });

  it('quita el # inicial, usa / para la raíz, elimina duplicados y corta en MAXIMO_ERRORES', () => {
    const repetidos = [unidad('#/a', 'x'), unidad('#/a', 'x'), unidad('#', 'raíz')];
    expect(traducirErrores(repetidos)).toEqual([
      { ruta: '/a', mensaje: 'x' },
      { ruta: '/', mensaje: 'raíz' },
    ]);
    const muchos = Array.from({ length: MAXIMO_ERRORES + 15 }, (_, i) => unidad(`#/campo/${i}`, `error ${i}`));
    expect(traducirErrores(muchos)).toHaveLength(MAXIMO_ERRORES);
  });

  it('omite los envoltorios y sitúa la propiedad no permitida en su ruta; una declarada que falla no se duplica', () => {
    const salida: OutputUnit[] = [
      { keyword: 'properties', keywordLocation: '#/properties', instanceLocation: '#', error: 'Property "version" does not match schema.' },
      { keyword: 'const', keywordLocation: '#/properties/version/const', instanceLocation: '#/version', error: 'Instance does not match 1.' },
      { keyword: 'additionalProperties', keywordLocation: '#/additionalProperties', instanceLocation: '#', error: 'Property "version" does not match additional properties schema.' },
      { keyword: 'false', keywordLocation: '#/additionalProperties', instanceLocation: '#/version', error: 'False boolean schema.' },
      { keyword: 'additionalProperties', keywordLocation: '#/additionalProperties', instanceLocation: '#', error: 'Property "a/b" does not match additional properties schema.' },
      { keyword: 'false', keywordLocation: '#/additionalProperties', instanceLocation: '#/a~1b', error: 'False boolean schema.' },
    ];
    expect(traducirErrores(salida)).toEqual([
      { ruta: '/version', mensaje: 'Instance does not match 1.' },
      { ruta: '/a~1b', mensaje: 'Property "a/b" does not match additional properties schema.' },
    ]);
  });

  it('conserva en la ubicación del objeto un additionalProperties cuyo mensaje no nombra la propiedad', () => {
    const salida: OutputUnit[] = [
      { keyword: 'minimum', keywordLocation: '#/properties/firma/properties/nivel/minimum', instanceLocation: '#/firma/nivel', error: '0 is less than 1.' },
      { keyword: 'additionalProperties', keywordLocation: '#/properties/firma/additionalProperties', instanceLocation: '#/firma', error: 'Additional properties are not allowed.' },
    ];
    expect(traducirErrores(salida)).toEqual([
      { ruta: '/firma/nivel', mensaje: '0 is less than 1.' },
      { ruta: '/firma', mensaje: 'Additional properties are not allowed.' },
    ]);
  });
});

describe('fragmentos de un esquema (validadorDeFragmento)', () => {
  const SOMBRA = '/properties/resultados/properties/recaptura_shadow';

  it('valida el bloque recaptura_shadow de evaluacion_corrida.v1 con su ejemplo válido y rechaza el inválido', async () => {
    const valido = await validarFragmento('evaluacion_corrida.v1', SOMBRA, recapturaSombraValida.value.resultados.recaptura_shadow);
    expect(valido).toEqual({ valido: true, errores: [] });
    const invalido = await validarFragmento('evaluacion_corrida.v1', SOMBRA, recapturaSombraInvalida.value.resultados.recaptura_shadow);
    expect(invalido.valido).toBe(false);
    expect(invalido.errores.map((e) => e.ruta)).toContain('/evidencia_id');
  });

  it('los $ref #/$defs/… del fragmento resuelven contra los $defs copiados de la raíz', async () => {
    const bloque = structuredClone(recapturaSombraValida.value.resultados.recaptura_shadow) as { cortes: { tp: number }[] };
    bloque.cortes[0]!.tp = -1;
    const resultado = await validarFragmento('evaluacion_corrida.v1', SOMBRA, bloque);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.map((e) => e.ruta)).toContain('/cortes/0/tp');
  });

  it('memoriza por esquema y puntero; un nombre desconocido o un puntero sin destino se rechazan y se reintentan', async () => {
    expect(validadorDeFragmento('evaluacion_corrida.v1', SOMBRA)).toBe(validadorDeFragmento('evaluacion_corrida.v1', SOMBRA));
    await expect(validadorDeFragmento('toString' as NombreEsquema, SOMBRA)).rejects.toThrow('Esquema desconocido: toString');
    const primero = validadorDeFragmento('evaluacion_corrida.v1', '/properties/no_existe');
    await expect(primero).rejects.toThrow('Fragmento inexistente: /properties/no_existe');
    const segundo = validadorDeFragmento('evaluacion_corrida.v1', '/properties/no_existe');
    expect(segundo).not.toBe(primero);
    await expect(segundo).rejects.toThrow('Fragmento inexistente');
  });

  it('extraerFragmento: RFC 6901 (~1 y ~0), $defs de la raíz con los propios encima, $schema e $id de la raíz', () => {
    const esquema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'https://qtpillo.quipux.com/schemas/prueba.v1.json',
      $defs: { a: { type: 'string' }, b: { type: 'number' } },
      required: ['x'],
      properties: {
        'x/y': { type: 'object', $defs: { b: { type: 'integer' } }, properties: { v: { $ref: '#/$defs/b' } } },
        'm~n': { type: 'string' },
      },
    } as unknown as Schema;
    expect(extraerFragmento(esquema, '/properties/x~1y')).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'https://qtpillo.quipux.com/schemas/prueba.v1.json',
      type: 'object',
      $defs: { a: { type: 'string' }, b: { type: 'integer' } },
      properties: { v: { $ref: '#/$defs/b' } },
    });
    expect(extraerFragmento(esquema, '/properties/m~0n')).toMatchObject({ type: 'string' });
    expect(extraerFragmento(esquema, '')).toMatchObject({ required: ['x'] });
    expect(extraerFragmento({ type: 'object' } as Schema, '')).toEqual({ type: 'object', $defs: {} });
    expect(() => extraerFragmento(esquema, 'properties')).toThrow('Puntero inválido: properties');
    expect(() => extraerFragmento(esquema, '/required')).toThrow('Fragmento inexistente: /required');
    expect(() => extraerFragmento(esquema, '/constructor')).toThrow('Fragmento inexistente');
    expect(() => extraerFragmento(esquema, '/required/0')).toThrow('Fragmento inexistente');
  });
});
