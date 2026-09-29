import type { DetallePublicado } from '@contratos/generated/ts/detalle_territorial.v1';
import type { FilaTerritorio, MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';

import {
  DETALLE_EJEMPLO,
  DETALLE_SUPRIMIDO,
  GEOJSON_BARRIOS_C14,
  GEOJSON_COMUNAS,
  GEOJSON_MUNICIPIOS,
  MAPA_BARRIOS_C14,
  detalleComuna1,
  mapaComunas,
  mapaComunasPocosReales,
  mapaBarriosPadreOculto,
  mapaMunicipios,
  mapaMunicipiosRaizOculta,
} from './mapa-territorial.fixtures';
import {
  AVISO_MEZCLA,
  BANDA_SIN_CAMBIO,
  COLUMNAS_TERRITORIOS,
  ErrorFormaTerritorial,
  TOKENS_MAPA,
  argumentosAgregados,
  argumentosDetalle,
  argumentosGeojson,
  celdaCsv,
  cifraRespetaK,
  clasificar,
  cocienteLocalizacion,
  concentracionTop3,
  construirCsv,
  cortesCuantiles,
  describirAlcance,
  destinoProfundizar,
  detalleCoherente,
  escaparHtml,
  filaCoherente,
  mismoCorte,
  rotulosSinSolape,
  etiquetaCorta,
  esCodigoFiltro,
  esIdTerritorio,
  etiquetaOculto,
  etiquetaTipo,
  filasComposicion,
  filasEstados,
  filasOrigenDetalle,
  filasSerieSemanal,
  filasTablaTerritorios,
  filasVehiculos,
  formatearDiaCorto,
  formatearMetrica,
  formatearTooltipTerritorio,
  geoJsonRegistrable,
  geojsonCoherente,
  insigniasOrigen,
  kpisTerritoriales,
  latitudMedia,
  lecturaMetrica,
  leerPaletaMapa,
  leyendaMapa,
  mapaCoherente,
  migasDePan,
  nivelDeId,
  nombreArchivoCsv,
  nombreRegistro,
  nombreTerritorio,
  opcionMapaTerritorial,
  opcionSerieSemanal,
  origenesCanonicos,
  rankingTerritorios,
  rejillaDiaFranja,
  resumenMapaTerritorial,
  textoCifra,
  textoCifraOrigen,
  textoLq,
  textoMediana,
  textoProfundizar,
  textoRankingVacio,
  textoValorMetrica,
  tituloLeyenda,
  TOKENS_SECUENCIALES,
  traducirErrorTerritorial,
  umbralesDivergentes,
  validarFiltros,
  variacionCifras,
  verificarDetalle,
  verificarGeojson,
  verificarMapa,
  type FiltrosTerritoriales,
  type PaletaMapa,
} from './mapa-territorial.logica';

const FILTROS: FiltrosTerritoriales = { desde: '2026-08-29', hasta: '2026-09-27', origenes: ['real'], estados: [], codigos: [], vehiculos: [] };
const NOMBRES = new Map([...GEOJSON_COMUNAS.features, ...GEOJSON_MUNICIPIOS.features, ...GEOJSON_BARRIOS_C14.features].map((f) => [f.id, f.properties.nombre] as const));

/** Paleta falsa: cada token devuelve un hex distinto y reconocible (#00000N). */
const PALETA: PaletaMapa = leerPaletaMapa({
  getPropertyValue: (token: string) => {
    const i = TOKENS_MAPA.indexOf(token as (typeof TOKENS_MAPA)[number]);
    if (i >= 0) return ` #0000${String(i + 10).padStart(2, '0')} `;
    return token === '--qx-text' ? '#111111' : '#FFFFFF';
  },
});

function filaBase(extra: Partial<FilaTerritorio>): FilaTerritorio {
  return {
    id: 'M05001-C01',
    n: 10,
    suprimido: false,
    n_anterior: 8,
    suprimido_anterior: false,
    densidad_km2: 2,
    variacion: 0.25,
    tasa_aprobacion: 0.5,
    tasa_descarte: 0.1,
    codigo_principal: 'C.02',
    participacion_principal: 0.5,
    ...extra,
  };
}

describe('mapa territorial: dominio y filtros', () => {
  it('reconoce ids jerárquicos, su nivel y los códigos del filtro', () => {
    expect(esIdTerritorio('M05001')).toBe(true);
    expect(esIdTerritorio('M05001-C14-BINST4')).toBe(true);
    expect(esIdTerritorio('m05001')).toBe(false);
    expect(esIdTerritorio(5)).toBe(false);
    expect([nivelDeId('M05001'), nivelDeId('M05001-C14'), nivelDeId('M05001-C14-B1401')]).toEqual([1, 2, 3]);
    expect(esCodigoFiltro('C.02')).toBe(true);
    expect(esCodigoFiltro('sin_clasificar')).toBe(true);
    expect(esCodigoFiltro('c.02')).toBe(false);
    expect(origenesCanonicos(['sin_origen', 'real'])).toEqual(['real', 'sin_origen']);
  });

  it('valida fechas, rango, orígenes, estados, códigos y vehículos como la base', () => {
    expect(validarFiltros(FILTROS)).toEqual([]);
    expect(validarFiltros({ ...FILTROS, desde: '2026-02-30', hasta: 'x' }).map((e) => e.campo)).toEqual(['desde', 'hasta']);
    expect(validarFiltros({ ...FILTROS, desde: '2026-09-28' }).map((e) => e.campo)).toEqual(['rango']);
    expect(validarFiltros({ ...FILTROS, desde: '2025-01-01' })[0]?.mensaje).toMatch(/366 días/);
    expect(validarFiltros({ ...FILTROS, origenes: [] }).map((e) => e.campo)).toEqual(['origenes']);
    expect(validarFiltros({ ...FILTROS, origenes: ['real', 'real'] }).map((e) => e.campo)).toEqual(['origenes']);
    expect(validarFiltros({ ...FILTROS, origenes: ['mixto' as never] }).map((e) => e.campo)).toEqual(['origenes']);
    expect(
      validarFiltros({ ...FILTROS, estados: ['purgado' as never], codigos: ['C2'], vehiculos: ['avion' as never] }).map((e) => e.campo),
    ).toEqual(['estados', 'codigos', 'vehiculos']);
  });

  it('arma los argumentos exactos de las tres RPC: sin filtros vacíos, orígenes siempre y en orden canónico', () => {
    expect(argumentosGeojson(2, null)).toEqual({ p_ciudad_id: '05001', p_nivel: 2 });
    expect(argumentosGeojson(3, 'M05001-C14')).toEqual({ p_ciudad_id: '05001', p_nivel: 3, p_padre_id: 'M05001-C14' });
    expect(argumentosAgregados(2, null, { ...FILTROS, origenes: ['sin_origen', 'real'] })).toEqual({
      p_ciudad_id: '05001',
      p_nivel: 2,
      p_desde: '2026-08-29',
      p_hasta: '2026-09-27',
      p_origenes: ['real', 'sin_origen'],
    });
    expect(
      argumentosDetalle('M05001-C01', { ...FILTROS, estados: ['aprobado'], codigos: ['C.02', 'sin_clasificar'], vehiculos: ['moto'] }),
    ).toEqual({
      p_territorio_id: 'M05001-C01',
      p_desde: '2026-08-29',
      p_hasta: '2026-09-27',
      p_origenes: ['real'],
      p_estados: ['aprobado'],
      p_codigos: ['C.02', 'sin_clasificar'],
      p_tipos_vehiculo: ['moto'],
    });
    expect(argumentosAgregados(3, 'M05001-C14', FILTROS)['p_padre_id']).toBe('M05001-C14');
  });
});

describe('mapa territorial: verificación de las respuestas (fallo cerrado)', () => {
  it('acepta los ejemplos válidos y los fixtures sintéticos', async () => {
    await expect(verificarGeojson(GEOJSON_BARRIOS_C14)).resolves.toBe(GEOJSON_BARRIOS_C14);
    await expect(verificarGeojson(GEOJSON_COMUNAS)).resolves.toBe(GEOJSON_COMUNAS);
    await expect(verificarGeojson(GEOJSON_MUNICIPIOS)).resolves.toBe(GEOJSON_MUNICIPIOS);
    await expect(verificarMapa(MAPA_BARRIOS_C14)).resolves.toBe(MAPA_BARRIOS_C14);
    for (const origenes of [['real'], ['real', 'simulado'], ['real', 'simulado', 'sin_origen'], ['simulado', 'sin_origen']] as const) {
      const mapa = mapaComunas(origenes);
      await expect(verificarMapa(mapa), origenes.join('+')).resolves.toBe(mapa);
    }
    await expect(verificarMapa(mapaComunasPocosReales())).resolves.toBeTruthy();
    await expect(verificarMapa(mapaMunicipios())).resolves.toBeTruthy();
    await expect(verificarDetalle(DETALLE_EJEMPLO)).resolves.toBe(DETALLE_EJEMPLO);
    await expect(verificarDetalle(DETALLE_SUPRIMIDO)).resolves.toBe(DETALLE_SUPRIMIDO);
    await expect(verificarDetalle(detalleComuna1(['real', 'sin_origen']))).resolves.toBeTruthy();
  });

  it('rechaza con ErrorFormaTerritorial (MAPT-FORMA) lo que no cumple el esquema', async () => {
    await expect(verificarMapa({ version: 1 })).rejects.toBeInstanceOf(ErrorFormaTerritorial);
    const error = await verificarGeojson(null).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'MAPT-FORMA', message: 'forma_inesperada: territorios_geojson.v1' });
    await expect(verificarDetalle({ ...DETALLE_EJEMPLO, latitud: 6.2 })).rejects.toBeInstanceOf(ErrorFormaTerritorial);
  });

  it('una cifra publicada entre 1 y k − 1 es una fuga de privacidad: se rechaza aunque el esquema la admita', async () => {
    expect([cifraRespetaK(null, 5), cifraRespetaK(0, 5), cifraRespetaK(5, 5), cifraRespetaK(4, 5)]).toEqual([true, true, true, false]);
    const fuga = mapaComunas();
    const conFuga: MapaTerritorialV1 = { ...fuga, territorios: fuga.territorios.map((t, i) => (i === 0 ? { ...t, n: 3 } : t)) };
    expect(mapaCoherente(conFuga)).toBe(false);
    await expect(verificarMapa(conFuga)).rejects.toBeInstanceOf(ErrorFormaTerritorial);
    expect(mapaCoherente({ ...fuga, meta: { ...fuga.meta, reportes_fuera: { n: 2, suprimido: false } } })).toBe(false);
    expect(mapaCoherente({ ...fuga, meta: { ...fuga.meta, por_origen: { real: { n: 4, suprimido: false }, simulado: null, sin_origen: null } } })).toBe(false);
  });

  it('la coherencia del mapa exige orígenes canónicos con su por_origen, total de filas, ids únicos y del alcance', () => {
    const base = mapaComunas(['real', 'simulado']);
    expect(mapaCoherente(base)).toBe(true);
    expect(mapaCoherente({ ...base, meta: { ...base.meta, origenes: ['simulado', 'real'] } })).toBe(false);
    expect(mapaCoherente({ ...base, meta: { ...base.meta, por_origen: { ...base.meta.por_origen, simulado: null } } })).toBe(false);
    expect(mapaCoherente({ ...base, meta: { ...base.meta, por_origen: { ...base.meta.por_origen, sin_origen: { n: 5, suprimido: false } } } })).toBe(false);
    expect(mapaCoherente({ ...base, meta: { ...base.meta, territorios_total: 7 } })).toBe(false);
    expect(mapaCoherente({ ...base, territorios: [base.territorios[0]!, ...base.territorios.slice(0, 7)] })).toBe(false);
    expect(mapaCoherente({ ...base, territorios: base.territorios.map((t, i) => (i ? t : { ...t, id: 'M05001' })) })).toBe(false);
    expect(mapaCoherente({ ...base, meta: { ...base.meta, padre_id: 'M05001-C14' } })).toBe(false);
  });

  it('filas coherentes con su supresión: n nulo sii suprimida, n_anterior nulo sii suprimido el anterior, sin derivadas en lo oculto', () => {
    const publicada = mapaComunas().territorios[0]!;
    const oculta = mapaComunas().territorios.find((t) => t.suprimido)!;
    expect(filaCoherente(publicada)).toBe(true);
    expect(filaCoherente(oculta)).toBe(true);
    expect(filaCoherente({ ...publicada, suprimido: true })).toBe(false);
    expect(filaCoherente({ ...oculta, suprimido: false })).toBe(false);
    expect(filaCoherente({ ...publicada, suprimido_anterior: true })).toBe(false);
    expect(filaCoherente({ ...publicada, n_anterior: null, suprimido_anterior: true })).toBe(false);
    expect(filaCoherente({ ...publicada, n_anterior: null, suprimido_anterior: true, variacion: null })).toBe(true);
    for (const derivada of ['densidad_km2', 'variacion', 'tasa_aprobacion', 'tasa_descarte', 'participacion_principal'] as const) {
      expect(filaCoherente({ ...oculta, [derivada]: 0.5 }), derivada).toBe(false);
    }
    expect(filaCoherente({ ...oculta, codigo_principal: 'C.02' })).toBe(false);
    const base = mapaComunas();
    expect(mapaCoherente({ ...base, territorios: base.territorios.map((t) => (t.suprimido ? { ...t, densidad_km2: 3.2 } : t)) })).toBe(false);
  });

  it('la coherencia del GeoJSON exige ids únicos, del nivel, iguales en feature y properties, y descendientes del padre', () => {
    const [primera, segunda] = GEOJSON_BARRIOS_C14.features;
    expect(geojsonCoherente(GEOJSON_BARRIOS_C14)).toBe(true);
    expect(geojsonCoherente({ ...GEOJSON_BARRIOS_C14, features: [primera!, primera!] })).toBe(false);
    expect(geojsonCoherente({ ...GEOJSON_BARRIOS_C14, features: [{ ...segunda!, id: 'M05001-C14-B9999' }] })).toBe(false);
    expect(geojsonCoherente({ ...GEOJSON_BARRIOS_C14, meta: { ...GEOJSON_BARRIOS_C14.meta, padre_id: 'M05001-C13' } })).toBe(false);
    expect(geojsonCoherente({ ...GEOJSON_BARRIOS_C14, meta: { ...GEOJSON_BARRIOS_C14.meta, nivel: 2 } })).toBe(false);
  });

  it('la coherencia del detalle exige particiones completas en su orden, k y orígenes canónicos', () => {
    const detalle = detalleComuna1();
    expect(detalleCoherente(detalle)).toBe(true);
    expect(detalleCoherente(DETALLE_SUPRIMIDO)).toBe(true);
    expect(detalleCoherente({ ...DETALLE_SUPRIMIDO, meta: { ...DETALLE_SUPRIMIDO.meta, origenes: ['sin_origen', 'real'] } })).toBe(false);
    expect(detalleCoherente({ ...detalle, n: 2 })).toBe(false);
    expect(detalleCoherente({ ...detalle, por_codigo: [...detalle.por_codigo].reverse() })).toBe(false);
    expect(detalleCoherente({ ...detalle, por_estado: detalle.por_estado.slice(1) })).toBe(false);
    expect(detalleCoherente({ ...detalle, por_tipo_vehiculo: detalle.por_tipo_vehiculo.map((f, i) => (i ? f : { clave: f.clave, n: 3, suprimido: false as const })) })).toBe(false);
    expect(detalleCoherente({ ...detalle, por_dia_franja: detalle.por_dia_franja.slice(0, 27) })).toBe(false);
    expect(detalleCoherente({ ...detalle, serie_semanal: [...detalle.serie_semanal].reverse() })).toBe(false);
    expect(detalleCoherente({ ...detalle, por_origen: { real: null, simulado: null, sin_origen: null } })).toBe(false);
  });
});

describe('mapa territorial: métricas y clases', () => {
  it('lee cada métrica: lo suprimido gana, un 0 publicado es «Sin reportes» (salvo en la variación) y una derivada nula es «sin dato» con su motivo', () => {
    expect(lecturaMetrica(filaBase({ suprimido: true, n: null }), 'densidad', 5)).toEqual({ tipo: 'suprimido' });
    expect(lecturaMetrica(filaBase({}), 'reportes', 5)).toEqual({ tipo: 'valor', valor: 10 });
    expect(lecturaMetrica(filaBase({}), 'densidad', 5)).toEqual({ tipo: 'valor', valor: 2 });
    expect(lecturaMetrica(filaBase({ densidad_km2: null }), 'densidad', 5)).toEqual({ tipo: 'sin_dato', motivo: 'Sin área publicada' });
    expect(lecturaMetrica(filaBase({}), 'variacion', 5)).toEqual({ tipo: 'valor', valor: 0.25 });
    expect(lecturaMetrica(filaBase({ variacion: null, suprimido_anterior: true, n_anterior: null }), 'variacion', 5)).toMatchObject({ motivo: 'Periodo anterior oculto por privacidad' });
    expect(lecturaMetrica(filaBase({ variacion: null, n_anterior: 0 }), 'variacion', 5)).toMatchObject({ motivo: 'Sin reportes en el periodo anterior' });
    expect(lecturaMetrica(filaBase({ variacion: null }), 'variacion', 5)).toMatchObject({ motivo: 'Sin dato del periodo anterior' });
    expect(lecturaMetrica(filaBase({}), 'aprobacion', 5)).toEqual({ tipo: 'valor', valor: 0.5 });
    expect(lecturaMetrica(filaBase({ tasa_aprobacion: null }), 'aprobacion', 7)).toMatchObject({ motivo: 'Menos de 7 decisiones publicadas' });
    expect(lecturaMetrica(filaBase({}), 'descarte', 5)).toEqual({ tipo: 'valor', valor: 0.1 });
    for (const metrica of ['reportes', 'densidad', 'aprobacion', 'descarte'] as const) {
      expect(lecturaMetrica(filaBase({ n: 0, densidad_km2: 0, tasa_aprobacion: null, tasa_descarte: null }), metrica, 5), metrica).toEqual({ tipo: 'cero' });
    }
    // En la variación cuenta la diferencia: 0 frente a 8 es una bajada del 100 %, no «Sin reportes».
    expect(lecturaMetrica(filaBase({ n: 0, variacion: -1 }), 'variacion', 5)).toEqual({ tipo: 'valor', valor: -1 });
    // Una tasa del 0 % en un territorio con reportes sí es un valor.
    expect(lecturaMetrica(filaBase({ tasa_descarte: 0 }), 'descarte', 5)).toEqual({ tipo: 'valor', valor: 0 });
    expect(lecturaMetrica(filaBase({ tasa_descarte: null }), 'descarte', 5)).toMatchObject({ motivo: 'Descartes ocultos por privacidad' });
  });

  it('cortesCuantiles: el 0 con su propia clase, cuantiles de igual tamaño, ≤ 6 clases, sin clases vacías', () => {
    expect(cortesCuantiles([])).toEqual([]);
    expect(cortesCuantiles([0, 0])).toEqual([{ min: 0, max: 0 }]);
    expect(cortesCuantiles([12])).toEqual([{ min: 12, max: 12 }]);
    expect(cortesCuantiles([0, 5, 7, 9, 12, 40])).toEqual([
      { min: 0, max: 0 },
      { min: 5, max: 5 },
      { min: 7, max: 7 },
      { min: 9, max: 9 },
      { min: 12, max: 12 },
      { min: 40, max: 40 },
    ]);
    const muchos = Array.from({ length: 120 }, (_, i) => i + 5);
    const cortes = cortesCuantiles(muchos);
    expect(cortes).toHaveLength(6);
    expect(cortes[0]).toEqual({ min: 5, max: 24 });
    expect(cortes.at(-1)).toEqual({ min: 105, max: 124 });
    expect(cortesCuantiles([5, 5, 5, 6])).toEqual([
      { min: 5, max: 5 },
      { min: 6, max: 6 },
    ]);
    expect(cortesCuantiles([Number.NaN, -1, 3])).toEqual([{ min: 3, max: 3 }]);
  });

  it('umbralesDivergentes: terciles simétricos de |variación| fuera de la banda ±5 %', () => {
    expect(umbralesDivergentes([0, 0.02, -0.05])).toEqual([]);
    expect(umbralesDivergentes([0.1, -0.2, 0.3, -0.6, 0.9, 1.5])).toEqual([0.2, 0.6, 1.5]);
    expect(umbralesDivergentes([0.5, -0.5])).toEqual([0.5]);
  });

  it('clasifica los reportes de las comunas: el calor solo sobre n > 0 (desde la clase 1), el 0 «Sin reportes» y lo oculto aparte', () => {
    const c = clasificar(mapaComunas(), 'reportes');
    expect(c.escala).toBe('secuencial');
    expect(c.ceros).toBe(1);
    expect(c.suprimidos).toBe(2);
    expect(c.sinDato).toBe(0);
    expect(c.clases.map((k) => [k.etiqueta, k.token, k.territorios])).toEqual([
      ['7', '--qx-mapa-sec-1', 1],
      ['12', '--qx-mapa-sec-2', 1],
      ['25', '--qx-mapa-sec-4', 1],
      ['45', '--qx-mapa-sec-5', 1],
      ['60', '--qx-mapa-sec-6', 1],
    ]);
    expect(c.clases.some((k) => k.min === 0)).toBe(false);
    expect(c.asignaciones.get('M05001-C03')).toEqual({ tipo: 'cero' });
    expect(c.asignaciones.get('M05001-C04')).toEqual({ tipo: 'suprimido' });
    expect(c.asignaciones.get('M05001-C08')).toEqual({ tipo: 'clase', clase: 'clase-5', valor: 60 });
    // Todo en 0: ninguna clase de calor, solo «Sin reportes».
    const todoCero = clasificar({ ...mapaComunas(), territorios: [filaBase({ n: 0 }), filaBase({ id: 'M05001-C02', n: 0 })] }, 'reportes');
    expect([todoCero.clases, todoCero.ceros]).toEqual([[], 2]);
  });

  it('con una sola clase positiva usa un paso medio-alto y las tasas se rotulan en porcentaje', () => {
    // El ejemplo del contrato publica un 0 y una sola cifra positiva.
    const positiva = MAPA_BARRIOS_C14.territorios.find((t) => !t.suprimido && (t.n ?? 0) > 0)!.n!;
    const unica = clasificar(MAPA_BARRIOS_C14, 'reportes');
    expect(unica.clases.map((c) => [c.etiqueta, c.token])).toEqual([[String(positiva), '--qx-mapa-sec-4']]);
    expect(unica.ceros).toBe(MAPA_BARRIOS_C14.territorios.filter((t) => t.n === 0).length);
    const tasas = clasificar(mapaComunas(), 'aprobacion');
    expect(tasas.clases.map((c) => c.etiqueta)).toEqual(['50 %', '60 %', '75 %', '80 %']);
    expect([tasas.ceros, tasas.sinDato]).toEqual([1, 1]);
    expect(clasificar(mapaComunas(), 'densidad').clases[0]?.etiqueta).toBe('5,7');
    // Una tasa del 0 % con reportes conserva su clase propia, la más cercana al fondo.
    const descarte = clasificar({ ...mapaComunas(), territorios: [filaBase({ tasa_descarte: 0 }), filaBase({ id: 'M05001-C02', tasa_descarte: 0.3 })] }, 'descarte');
    expect(descarte.clases.map((c) => [c.etiqueta, c.token])).toEqual([
      ['0 %', '--qx-mapa-sec-1'],
      ['30 %', '--qx-mapa-sec-4'],
    ]);
    const densidadAlta = clasificar({ ...mapaComunas(), territorios: [filaBase({ densidad_km2: 12.5 }), filaBase({ id: 'M05001-C02', densidad_km2: 30 })] }, 'densidad');
    expect(densidadAlta.clases.map((c) => c.etiqueta)).toEqual(['13', '30']);
  });

  it('clasifica la variación en la escala divergente 3 + 1 + 3 con los mismos umbrales en los dos brazos', () => {
    const territorios = [0.02, -0.1, 0.1, -0.4, 0.4, -1, 1.2].map((variacion, i) => filaBase({ id: `M05001-C0${i + 1}`, variacion }));
    const c = clasificar({ ...mapaComunas(), territorios }, 'variacion');
    expect(c.escala).toBe('divergente');
    expect(c.clases.map((k) => [k.id, k.token, k.territorios])).toEqual([
      ['baja-3', '--qx-mapa-div-neg-3', 1],
      ['baja-2', '--qx-mapa-div-neg-2', 1],
      ['baja-1', '--qx-mapa-div-neg-1', 1],
      ['cero', '--qx-mapa-div-cero', 1],
      ['sube-1', '--qx-mapa-div-pos-1', 1],
      ['sube-2', '--qx-mapa-div-pos-2', 1],
      ['sube-3', '--qx-mapa-div-pos-3', 1],
    ]);
    expect(c.clases[0]).toMatchObject({ min: -1.2, max: -0.4, etiqueta: 'Baja 40–120 %' });
    expect(c.clases[3]?.etiqueta).toBe(`Sin cambio (±${BANDA_SIN_CAMBIO * 100} %)`);
    expect(c.asignaciones.get('M05001-C06')).toEqual({ tipo: 'clase', clase: 'baja-3', valor: -1 });
    // Una sola magnitud fuera de la banda: un paso medio por brazo.
    const dos = clasificar({ ...mapaComunas(), territorios: [filaBase({ variacion: 0.5 }), filaBase({ id: 'M05001-C02', variacion: 0 })] }, 'variacion');
    expect(dos.clases.map((k) => k.token)).toEqual(['--qx-mapa-div-neg-2', '--qx-mapa-div-cero', '--qx-mapa-div-pos-2']);
    // Sin variaciones publicadas solo queda la clase «sin cambio», y los nulos son «sin dato».
    const vacia = clasificar(mapaComunasPocosReales(), 'variacion');
    expect(vacia.clases.map((k) => k.id)).toEqual(['cero']);
    expect(vacia.sinDato).toBe(2);
    // En la variación nunca hay «Sin reportes»: 0 % sigue siendo el neutro divergente.
    expect(vacia.ceros).toBe(0);
    expect(dos.asignaciones.get('M05001-C02')).toEqual({ tipo: 'clase', clase: 'cero', valor: 0 });
  });

  it('formatea valores por métrica en es-CO, con signo en la variación', () => {
    expect(formatearMetrica(1240, 'reportes')).toBe('1.240');
    expect(formatearMetrica(3.456, 'densidad')).toBe('3,5');
    expect(formatearMetrica(0, 'densidad')).toBe('0');
    expect(formatearMetrica(0.125, 'variacion')).toBe('+13 %');
    expect(formatearMetrica(-0.4, 'variacion')).toBe('−40 %');
    expect(formatearMetrica(0, 'variacion')).toBe('0 %');
    expect(formatearMetrica(0.456, 'aprobacion')).toBe('46 %');
    expect(textoValorMetrica(1, 'reportes')).toBe('1 reporte');
    expect(textoValorMetrica(12, 'reportes')).toBe('12 reportes');
    expect(textoValorMetrica(3.4, 'densidad')).toBe('3,4 reportes por km²');
    expect(textoValorMetrica(0.2, 'variacion')).toBe('+20 % vs periodo anterior');
    expect(textoValorMetrica(0.8, 'aprobacion')).toBe('80 % aprobados');
    expect(textoValorMetrica(0.1, 'descarte')).toBe('10 % descartados');
  });

  it('la leyenda trae las clases de calor y, aparte, «Sin reportes» con su cuenta, lo oculto con trama y su k, y el sin dato solo si lo hay', () => {
    const leyenda = leyendaMapa(clasificar(mapaComunas(), 'reportes'), 5);
    expect(leyenda.map((e) => [e.id, e.grupo])).toEqual([
      ['clase-1', 'escala'],
      ['clase-2', 'escala'],
      ['clase-3', 'escala'],
      ['clase-4', 'escala'],
      ['clase-5', 'escala'],
      ['sin-reportes', 'estado'],
      ['suprimido', 'estado'],
    ]);
    expect(leyenda.find((e) => e.id === 'sin-reportes')).toEqual({ id: 'sin-reportes', token: '--qx-mapa-cero', etiqueta: 'Sin reportes', cuenta: 1, trama: false, grupo: 'estado' });
    expect(leyenda.at(-1)).toEqual({ id: 'suprimido', token: '--qx-mapa-suprimido', etiqueta: 'Oculto por privacidad (n < 5)', cuenta: 2, trama: true, grupo: 'estado' });
    expect(leyenda.some((e) => e.id === 'sin-dato')).toBe(false);
    // «Sin reportes» nunca usa un paso de la rampa de calor.
    expect(TOKENS_SECUENCIALES).not.toContain(leyenda.find((e) => e.id === 'sin-reportes')?.token);
    const conSinDato = leyendaMapa(clasificar(mapaComunas(), 'aprobacion'), 5);
    expect(conSinDato.at(-1)).toMatchObject({ id: 'sin-dato', etiqueta: 'Sin dato', cuenta: 1, trama: false, grupo: 'estado' });
    // La variación no tiene «Sin reportes»: su neutro es la clase «sin cambio» de la escala.
    expect(leyendaMapa(clasificar(mapaComunas(), 'variacion'), 5).some((e) => e.id === 'sin-reportes')).toBe(false);
    expect(etiquetaOculto(10)).toBe('Oculto por privacidad (n < 10)');
    expect(['reportes', 'densidad', 'variacion', 'aprobacion', 'descarte'].map((m) => tituloLeyenda(m as never))).toEqual([
      'Reportes por territorio',
      'Reportes por km²',
      'Variación frente al periodo anterior',
      'Aprobados sobre decididos',
      'Descartados sobre recibidos',
    ]);
  });
});

describe('mapa territorial: nombres, migas y orígenes', () => {
  it('nombra territorios conocidos y da un nombre legible a los desconocidos', () => {
    expect(nombreTerritorio('M05001-C01', NOMBRES)).toBe('Comuna sintética 1');
    expect(nombreTerritorio('M05001', new Map())).toBe('Medellín');
    expect(nombreTerritorio('M05001-C99', new Map())).toBe('Territorio M05001-C99');
    expect(etiquetaTipo('area_institucional')).toBe('Área institucional');
    expect(etiquetaTipo('otro')).toBe('otro');
  });

  it('migas: Valle de Aburrá › Medellín › comuna o todos los barrios; la última es la actual', () => {
    expect(migasDePan(1, null, NOMBRES)).toEqual([{ etiqueta: 'Valle de Aburrá', nivel: 1, padre: null, actual: true }]);
    expect(migasDePan(2, null, NOMBRES).map((m) => [m.etiqueta, m.actual])).toEqual([
      ['Valle de Aburrá', false],
      ['Medellín', true],
    ]);
    expect(migasDePan(3, 'M05001-C01', NOMBRES).at(-1)).toEqual({ etiqueta: 'Comuna sintética 1', nivel: 3, padre: 'M05001-C01', actual: true });
    expect(migasDePan(3, null, NOMBRES).at(-1)).toMatchObject({ etiqueta: 'Todos los barrios y veredas', padre: null });
    expect(migasDePan(3, 'M05001', NOMBRES).at(-1)).toMatchObject({ etiqueta: 'Todos los barrios y veredas', padre: null });
  });

  it('profundizar: municipio → comunas (Medellín sin padre), comuna → barrios, barrio o sin hijos → nada', () => {
    expect(destinoProfundizar('M05001', true)).toEqual({ nivel: 2, padre: null });
    expect(destinoProfundizar('M05088', true)).toEqual({ nivel: 2, padre: 'M05088' });
    expect(destinoProfundizar('M05001-C14', true)).toEqual({ nivel: 3, padre: 'M05001-C14' });
    expect(destinoProfundizar('M05001-C14-B1401', true)).toBeNull();
    expect(destinoProfundizar('M05001-C14', false)).toBeNull();
    expect(textoProfundizar('M05001')).toBe('Ver comunas y corregimientos');
    expect(textoProfundizar('M05001-C14')).toBe('Ver barrios y veredas');
    expect(describirAlcance(1, null, NOMBRES)).toBe('los municipios del Valle de Aburrá');
    expect(describirAlcance(2, null, NOMBRES)).toBe('las comunas y corregimientos de Medellín');
    expect(describirAlcance(3, 'M05001-C01', NOMBRES)).toBe('los barrios y veredas de Comuna sintética 1');
    expect(describirAlcance(3, null, NOMBRES)).toBe('los barrios y veredas de Medellín');
  });

  it('insignias: de origen con algún no real, de mezcla con más de uno; nunca con solo reales', () => {
    expect(insigniasOrigen(['real'])).toEqual({ noReal: false, mezcla: false, texto: null });
    expect(insigniasOrigen(['simulado'])).toEqual({ noReal: true, mezcla: false, texto: 'Origen: Simulados' });
    expect(insigniasOrigen(['sin_origen', 'real'])).toEqual({ noReal: true, mezcla: true, texto: 'Origen: Reales + Sin origen' });
    expect(AVISO_MEZCLA).toBe('Mezcla de orígenes: no son métricas oficiales');
    expect(textoCifraOrigen(null)).toBeNull();
    expect(textoCifraOrigen({ n: null, suprimido: true })).toBe('oculto');
    expect(textoCifraOrigen({ n: 1240, suprimido: false })).toBe('1.240');
  });
});

describe('mapa territorial: KPIs, ranking y concentración', () => {
  it('cifras: lo oculto se escribe como tal y la variación solo con las dos publicadas', () => {
    expect(textoCifra({ n: null, suprimido: true })).toBe('Oculto por privacidad');
    expect(textoCifra({ n: 0, suprimido: false })).toBe('0');
    expect(variacionCifras({ n: 12, suprimido: false }, { n: 8, suprimido: false })).toBe(0.5);
    expect(variacionCifras({ n: 12, suprimido: false }, { n: 0, suprimido: false })).toBeNull();
    expect(variacionCifras({ n: null, suprimido: true }, { n: 8, suprimido: false })).toBeNull();
  });

  it('concentración top-3: solo con el total publicado mayor que 0', () => {
    expect(concentracionTop3(mapaComunas())).toBeCloseTo((60 + 45 + 25) / 163, 6);
    expect(concentracionTop3(mapaComunasPocosReales())).toBeNull();
    const cero = mapaComunas();
    expect(concentracionTop3({ ...cero, meta: { ...cero.meta, reportes_alcance: { n: 0, suprimido: false } } })).toBeNull();
  });

  it('KPIs del alcance: total con Δ, territorios, concentración, fuera del área y por origen', () => {
    const kpis = kpisTerritoriales(mapaComunas(['real', 'simulado']), 'Medellín');
    expect(kpis.map((k) => k.testid)).toEqual(['kpi-total', 'kpi-con-reportes', 'kpi-concentracion', 'kpi-fuera', 'kpi-origenes']);
    expect(kpis[0]).toMatchObject({ titulo: 'Reportes en Medellín', valor: '163', tendencia: 'sube', detalle: '+9 % frente a los 150 del periodo anterior' });
    expect(kpis[1]).toMatchObject({ valor: '5 de 8', detalle: '2 comunas y corregimientos con la cifra oculta por privacidad' });
    expect(kpis[2]?.valor).toBe('80 %');
    expect(kpis[3]).toMatchObject({ valor: '6', detalle: '3,2 % de los 186 reportes filtrados de la ciudad' });
    expect(kpis[4]?.valor).toBe('Reales 125 · Simulados 38');

    const ocultos = kpisTerritoriales(mapaComunasPocosReales(), 'Medellín');
    expect(ocultos[0]).toMatchObject({ valor: 'Oculto por privacidad', tendencia: null, detalle: 'Periodo anterior oculto por privacidad' });
    expect(ocultos[2]).toMatchObject({ valor: 'Oculto por privacidad', detalle: 'El total del alcance está oculto: la concentración no se calcula' });
    expect(ocultos[3]).toMatchObject({ valor: 'Oculto por privacidad', detalle: 'Oculto para no revelar un territorio con pocos reportes' });
    expect(ocultos[4]).toMatchObject({ valor: 'Oculto por privacidad', detalle: 'El reparto por origen del alcance está oculto' });

    const base = mapaComunas();
    const soloTotalOculto = kpisTerritoriales({ ...base, meta: { ...base.meta, reportes_alcance: { n: null, suprimido: true } } }, 'X');
    expect(soloTotalOculto[0]?.detalle).toBe('Variación no disponible: el total está oculto');
    const sinAnterior = kpisTerritoriales({ ...base, meta: { ...base.meta, reportes_alcance_anterior: { n: 0, suprimido: false } } }, 'X');
    expect(sinAnterior[0]?.detalle).toBe('Sin reportes en el periodo anterior');
    const igual = kpisTerritoriales({ ...base, meta: { ...base.meta, reportes_alcance_anterior: { n: 160, suprimido: false } } }, 'X');
    expect(igual[0]?.tendencia).toBe('igual');
    const baja = kpisTerritoriales({ ...base, meta: { ...base.meta, reportes_alcance_anterior: { n: 300, suprimido: false } } }, 'X');
    expect(baja[0]?.tendencia).toBe('baja');
    const unoOculto = kpisTerritoriales(MAPA_BARRIOS_C14, 'El Poblado');
    expect(unoOculto[1]?.detalle).toBe('2 barrios y veredas con la cifra oculta por privacidad');
    const ninguno = kpisTerritoriales({ ...base, meta: { ...base.meta, territorios_suprimidos: 1 } }, 'X');
    expect(ninguno[1]?.detalle).toBe('1 comuna o corregimiento con la cifra oculta por privacidad');
    const cero = kpisTerritoriales({ ...base, meta: { ...base.meta, territorios_suprimidos: 0 } }, 'X');
    expect(cero[1]?.detalle).toBe('Ninguno oculto por privacidad');
  });

  it('partición raíz con un municipio oculto: total, concentración y orígenes ocultos; fuera publicado sin porcentaje; nunca 0 ni guion', async () => {
    const raiz = mapaMunicipiosRaizOculta();
    await expect(verificarMapa(raiz)).resolves.toBe(raiz);
    expect(concentracionTop3(raiz)).toBeNull();
    const kpis = kpisTerritoriales(raiz, 'el Valle de Aburrá');
    const porId = new Map(kpis.map((k) => [k.testid, k]));
    expect(porId.get('kpi-fuera')).toMatchObject({ valor: '6', detalle: 'Sin porcentaje: el total de la ciudad está oculto' });
    for (const id of ['kpi-total', 'kpi-concentracion', 'kpi-origenes']) {
      expect(porId.get(id)?.valor, id).toBe('Oculto por privacidad');
      expect(`${porId.get(id)?.valor} ${porId.get(id)?.detalle}`, id).not.toMatch(/(^|\s)(0|—)(\s|$)|%\s*de los/);
    }
    expect(porId.get('kpi-total')).toMatchObject({ tendencia: null, detalle: 'Periodo anterior oculto por privacidad' });
    // El ranking y la tabla siguen con los municipios publicados y el oculto no aparece como 0.
    const clasificacion = clasificar(raiz, 'reportes');
    expect(rankingTerritorios(clasificacion, NOMBRES).map((f) => f.id)).toEqual(['M05001', 'M05360']);
    expect(filasTablaTerritorios(raiz, NOMBRES).find((f) => f['territorio'] === 'Bello (sintético)')?.['reportes']).toBe('Oculto por privacidad');
    const csv = construirCsv(raiz, NOMBRES, { alcance: 'Municipios', fuentes: [], licenciaConjunto: 'CC BY-SA 4.0', generadoEn: new Date(0) });
    expect(csv).toContain('M05088,Bello (sintético),oculto por privacidad,oculto por privacidad');
    expect(resumenMapaTerritorial(raiz, clasificacion, NOMBRES, 'los municipios')).toContain('1 con la cifra oculta por privacidad');
  });

  it('barrios de una comuna oculta: todo oculto, sin ranking, y la mezcla de orígenes también oculta', async () => {
    const barrios = mapaBarriosPadreOculto();
    await expect(verificarMapa(barrios)).resolves.toBe(barrios);
    const clasificacion = clasificar(barrios, 'reportes');
    expect(clasificacion.suprimidos).toBe(barrios.territorios.length);
    expect(clasificacion.clases).toEqual([]);
    expect(rankingTerritorios(clasificacion, NOMBRES)).toEqual([]);
    expect(leyendaMapa(clasificacion, 5)).toEqual([{ id: 'suprimido', token: '--qx-mapa-suprimido', etiqueta: 'Oculto por privacidad (n < 5)', cuenta: 4, trama: true, grupo: 'estado' }]);
    const kpis = kpisTerritoriales(barrios, 'El Poblado');
    expect(kpis.find((k) => k.testid === 'kpi-origenes')?.valor).toBe('Oculto por privacidad');
    expect(kpis.find((k) => k.testid === 'kpi-concentracion')?.valor).toBe('Oculto por privacidad');
    // El 0 de BINST4 también sale oculto (descendiente de un oculto): la tabla lo nombra, no escribe 0.
    expect(filasTablaTerritorios(barrios, NOMBRES).every((f) => f['reportes'] === 'Oculto por privacidad')).toBe(true);
  });

  it('detalle con la cifra de la ciudad oculta: sin cociente de localización «×… vs ciudad» y la respuesta sigue siendo válida', async () => {
    const base = detalleComuna1();
    const sinCiudad = { ...base, ciudad_n: { n: null, suprimido: true as const }, ciudad_por_codigo: base.ciudad_por_codigo.map((f) => ({ clave: f.clave, n: null, suprimido: true as const })) };
    await expect(verificarDetalle(sinCiudad)).resolves.toBe(sinCiudad);
    const filas = filasComposicion(sinCiudad);
    expect(filas.every((f) => f.lq === null && f.textoLq === null)).toBe(true);
    expect(filas[0]).toMatchObject({ clave: 'C.02', texto: '20' });
  });

  it('con el total publicado en 0 la concentración dice «Sin reportes»; con un origen oculto y otro publicado se nombran por separado', () => {
    const base = mapaComunas(['real', 'simulado']);
    const cero = kpisTerritoriales({ ...base, meta: { ...base.meta, reportes_alcance: { n: 0, suprimido: false } } }, 'X');
    expect(cero.find((k) => k.testid === 'kpi-concentracion')).toMatchObject({ valor: 'Sin reportes', detalle: 'No hay reportes en el alcance' });
    const mixto = kpisTerritoriales({ ...base, meta: { ...base.meta, por_origen: { real: { n: 158, suprimido: false }, simulado: { n: null, suprimido: true }, sin_origen: null } } }, 'X');
    expect(mixto.find((k) => k.testid === 'kpi-origenes')?.valor).toBe('Reales 158 · Simulados oculto');
  });

  it('ranking: solo publicados con valor > 0, de mayor a menor, empate por nombre, barras relativas, nunca lo oculto ni un 0', () => {
    const ranking = rankingTerritorios(clasificar(mapaComunas(), 'reportes'), NOMBRES);
    // Cinco de ocho: la comuna 3 (0 publicado) y las dos ocultas no entran; la lista es más corta que el límite.
    expect(ranking.map((f) => [f.posicion, f.nombre, f.texto])).toEqual([
      [1, 'Comuna sintética 8', '60'],
      [2, 'Comuna sintética 1', '45'],
      [3, 'Comuna sintética 6', '25'],
      [4, 'Comuna sintética 2', '12'],
      [5, 'Comuna sintética 5', '7'],
    ]);
    expect(ranking[0]?.barra).toBe(1);
    expect(ranking.at(-1)?.barra).toBeCloseTo(7 / 60, 6);
    expect(ranking.every((f) => f.valor > 0)).toBe(true);
    expect(rankingTerritorios(clasificar(mapaComunas(), 'reportes'), NOMBRES, 2)).toHaveLength(2);
    const empate = clasificar({ ...mapaComunas(), territorios: [filaBase({ id: 'M05001-C02' }), filaBase({ id: 'M05001-C01' })] }, 'reportes');
    expect(rankingTerritorios(empate, NOMBRES).map((f) => f.id)).toEqual(['M05001-C01', 'M05001-C02']);
    expect(rankingTerritorios(clasificar(mapaComunas(), 'variacion'), NOMBRES)[0]).toMatchObject({ texto: '+50 %', barra: null });
    // Solo ceros: estado vacío (nunca una fila con 0).
    const ceros = clasificar({ ...mapaComunas(), territorios: [filaBase({ n: 0 }), filaBase({ id: 'M05001-C02', n: 0 })] }, 'reportes');
    expect(rankingTerritorios(ceros, NOMBRES)).toEqual([]);
    // Una tasa del 0 % tampoco entra; en la variación solo los que subieron.
    const descarte = clasificar({ ...mapaComunas(), territorios: [filaBase({ tasa_descarte: 0 }), filaBase({ id: 'M05001-C02', tasa_descarte: 0.3 })] }, 'descarte');
    expect(rankingTerritorios(descarte, NOMBRES).map((f) => f.id)).toEqual(['M05001-C02']);
    expect(rankingTerritorios(clasificar(mapaComunas(), 'variacion'), NOMBRES).every((f) => f.valor > 0)).toBe(true);
    expect(rankingTerritorios(clasificar(mapaComunasPocosReales(), 'variacion'), NOMBRES)).toEqual([]);
  });

  it('el estado vacío del ranking dice por qué según la métrica', () => {
    expect(textoRankingVacio('reportes')).toBe('Ningún territorio tiene reportes publicados con estos filtros: los demás tienen 0 o la cifra oculta por privacidad.');
    expect(textoRankingVacio('densidad')).toBe(textoRankingVacio('reportes'));
    expect(textoRankingVacio('variacion')).toBe('Ningún territorio con cifras publicadas subió frente al periodo anterior.');
    expect(textoRankingVacio('aprobacion')).toContain('tasa de aprobación publicada mayor que 0 %');
    expect(textoRankingVacio('descarte')).toContain('tasa de descarte publicada mayor que 0 %');
  });
});

describe('mapa territorial: detalle', () => {
  const detalle: DetallePublicado = detalleComuna1(['real', 'sin_origen']);

  it('composición por infracción con cociente de localización «×1,3 vs ciudad»', () => {
    const filas = filasComposicion(detalle);
    expect(filas).toHaveLength(7);
    expect(filas[0]).toMatchObject({ clave: 'C.02', etiqueta: 'C.02 · Estacionar en sitio prohibido', n: 20, texto: '20', textoLq: '×1,3 vs ciudad' });
    expect(filas[0]?.proporcion).toBeCloseTo(20 / 45, 6);
    expect(filas[3]).toMatchObject({ clave: 'C.24', n: 0, lq: null, textoLq: null });
    expect(textoLq(1.84)).toBe('×1,8 vs ciudad');
  });

  it('mismo corte: el detalle y el agregado comparten periodo, k, orígenes y filtros', () => {
    const mapa = mapaComunas(['real', 'simulado']).meta;
    const detalle = detalleComuna1(['real', 'simulado']).meta;
    expect(mismoCorte(detalle, mapa)).toBe(true);
    expect(mismoCorte({ ...detalle, origenes: ['real'] }, mapa)).toBe(false);
    expect(mismoCorte({ ...detalle, desde: '2026-09-01' }, mapa)).toBe(false);
    expect(mismoCorte({ ...detalle, hasta: '2026-09-26' }, mapa)).toBe(false);
    expect(mismoCorte({ ...detalle, k_minimo: 6 }, mapa)).toBe(false);
    expect(mismoCorte({ ...detalle, filtros: { ...detalle.filtros, estados: ['aprobado'] } }, mapa)).toBe(false);
  });

  it('cociente de localización: solo con las cuatro publicadas y denominadores > 0', () => {
    const p = (n: number) => ({ n, suprimido: false as const });
    const o = { n: null, suprimido: true as const };
    expect(cocienteLocalizacion(p(10), 20, p(30), p(120))).toBe(2);
    expect(cocienteLocalizacion(o, 20, p(30), p(120))).toBeNull();
    expect(cocienteLocalizacion(p(10), 20, o, p(120))).toBeNull();
    expect(cocienteLocalizacion(p(10), 20, p(30), o)).toBeNull();
    expect(cocienteLocalizacion(p(10), 0, p(30), p(120))).toBeNull();
    expect(cocienteLocalizacion(p(10), 20, p(0), p(120))).toBeNull();
    expect(cocienteLocalizacion(p(0), 20, p(30), p(120))).toBeNull();
  });

  it('estados, vehículos y orígenes del detalle con lo oculto nombrado y sin proporción', () => {
    expect(filasEstados(detalle).map((f) => [f.etiqueta, f.texto])).toContainEqual(['Aprobado', '24']);
    const vehiculos = filasVehiculos(DETALLE_EJEMPLO);
    // El ejemplo del contrato suprime la partición por vehículo entera (ceros incluidos): nunca se escribe 0.
    expect(vehiculos).toHaveLength(8);
    expect(vehiculos.every((v) => v.suprimido && v.texto === 'Oculto por privacidad' && v.n === null && v.proporcion === null)).toBe(true);
    expect(vehiculos[0]?.etiqueta).toBe('Carro');
    expect(vehiculos.at(-1)?.etiqueta).toBe('No declarado');
    expect(filasOrigenDetalle(detalle).map((f) => [f.etiqueta, f.texto])).toEqual([
      ['Reales', '40'],
      ['Sin origen', '5'],
    ]);
    const sinReportes = { ...detalle, n: 0 };
    expect(filasEstados(sinReportes)[0]?.proporcion).toBeNull();
  });

  it('rejilla día × franja 7 × 4 con intensidad relativa, lo oculto nombrado y descripción para lectores', () => {
    const rejilla = rejillaDiaFranja(detalle);
    expect(rejilla.dias).toHaveLength(7);
    expect(rejilla.franjas).toEqual(['00–06 h', '06–12 h', '12–18 h', '18–24 h']);
    expect(rejilla.filas[0]?.[1]).toEqual({ texto: '8', suprimido: false, intensidad: 8 / 9, descripcion: 'Lunes de 06–12 h: 8 reportes' });
    expect(rejilla.filas[0]?.[3]).toMatchObject({ texto: 'Oculto', suprimido: true, intensidad: 0, descripcion: 'Lunes de 18–24 h: oculto por privacidad' });
    const vacia = rejillaDiaFranja({ ...detalle, por_dia_franja: detalle.por_dia_franja.map((c) => ({ ...c, n: 0, suprimido: false as const })) });
    expect(vacia.filas.flat().every((c) => c.intensidad === 0)).toBe(true);
  });

  it('mediana en horas o días, y serie semanal con lo oculto como hueco', () => {
    expect(textoMediana(null)).toBeNull();
    expect(textoMediana(18.44)).toBe('18,4 h');
    expect(textoMediana(72)).toBe('3,0 días');
    expect(formatearDiaCorto('2026-09-14')).toMatch(/^14 (de )?sept?\.?$/);
    expect(formatearDiaCorto('x')).toBe('x');
    expect(filasSerieSemanal(detalle)[1]).toEqual({ semana: formatearDiaCorto('2026-08-31'), n: 'Oculto por privacidad' });
    const opcion = opcionSerieSemanal(detalle, { barra: '#000001', eje: '#000002', texto: '#000003', oculto: '#000004', trama: '#000005' }) as {
      series: { name: string; data: (number | null)[]; itemStyle: { color: string; decal?: { color: string } }; label?: { formatter: string } }[];
      tooltip: { formatter: (p: unknown) => string };
    };
    expect(opcion.series[0]?.data).toEqual([8, null, 12, 15, 5]);
    // La semana oculta no es un hueco: columna a toda altura (la mayor publicada) con trama y rótulo «Oculto».
    expect(opcion.series[1]).toMatchObject({ name: 'Oculto por privacidad', data: [null, 15, null, null, null], label: { formatter: 'Oculto' } });
    expect(opcion.series[1]?.itemStyle).toMatchObject({ color: '#000004', decal: { color: '#000005' } });
    const todoOculto = opcionSerieSemanal({ ...detalle, serie_semanal: detalle.serie_semanal.map((s) => ({ semana: s.semana, n: null, suprimido: true as const })) }, { barra: '', eje: '', texto: '', oculto: '', trama: '' }) as typeof opcion;
    expect(todoOculto.series[1]?.data).toEqual([1, 1, 1, 1, 1]);
    expect((opcion as unknown as { aria: unknown }).aria).toEqual({ enabled: true, decal: { show: false } });
    expect(opcion.tooltip.formatter([{ dataIndex: 1 }])).toContain('Oculto por privacidad');
    expect(opcion.tooltip.formatter({ dataIndex: 0 })).toContain('8 reportes');
    expect(opcion.tooltip.formatter([{ dataIndex: 9 }])).toBe('');
    expect(opcion.tooltip.formatter([])).toBe('');
  });
});

describe('mapa territorial: ECharts', () => {
  it('lee los 20 tokens del mapa del estilo calculado, recortados', () => {
    expect(Object.keys(PALETA.colores)).toHaveLength(20);
    expect(PALETA.colores).toHaveProperty('--qx-mapa-cero');
    expect(PALETA.colores['--qx-mapa-sec-1']).toBe('#000010');
    expect(PALETA.texto).toBe('#111111');
  });

  it('registra solo name = id y cp, con clave estable por alcance y latitud media para el aspecto', () => {
    const geo = geoJsonRegistrable(GEOJSON_BARRIOS_C14);
    expect(geo.features[0]?.properties).toEqual({ name: 'M05001-C14-B1401', cp: [-75.5725, 6.2075] });
    expect(Object.keys(geo.features[0]!)).toEqual(['type', 'properties', 'geometry']);
    expect(nombreRegistro(GEOJSON_BARRIOS_C14)).toBe('territorios:05001:3:M05001-C14');
    expect(nombreRegistro(GEOJSON_COMUNAS)).toBe('territorios:05001:2:*');
    expect(latitudMedia(GEOJSON_COMUNAS)).toBeCloseTo(6.21, 6);
    expect(latitudMedia({ ...GEOJSON_COMUNAS, features: [] })).toBe(0);
  });

  it('serie map: color por clase, trama en lo oculto, sin dato gris, anillo doble al seleccionar, roam y etiquetas', () => {
    const respuesta = mapaComunas();
    const clasificacion = clasificar(respuesta, 'reportes');
    const opcion = opcionMapaTerritorial({ nombreMapa: 'territorios:05001:2:*', geo: GEOJSON_COMUNAS, respuesta, clasificacion, paleta: PALETA }) as {
      aria: unknown;
      series: {
        type: string;
        map: string;
        roam: boolean;
        selectedMode: string;
        select: { itemStyle: Record<string, unknown> };
        label: { show: boolean };
        showLegendSymbol: boolean;
        data: { name: string; value: number | null; valorTexto: string; nota: string; itemStyle: { areaColor: string; decal?: { color: string } }; label: { show: boolean; formatter: string } }[];
      }[];
    };
    const serie = opcion.series[0]!;
    expect(opcion.aria).toEqual({ enabled: true, decal: { show: false } });
    expect(serie).toMatchObject({ type: 'map', map: 'territorios:05001:2:*', roam: true, selectedMode: 'single' });
    expect(serie.select.itemStyle).toMatchObject({ borderColor: PALETA.colores['--qx-mapa-borde-seleccion'], borderWidth: 3, shadowColor: PALETA.colores['--qx-mapa-resalte'] });
    expect(serie.label.show).toBe(false);
    expect(serie.showLegendSymbol).toBe(false);
    const porId = new Map(serie.data.map((d) => [d.name, d]));
    // Rótulos directos solo en los cinco con mayor valor publicado.
    expect(serie.data.filter((d) => d.label.show).map((d) => d.name).sort()).toEqual(['M05001-C01', 'M05001-C02', 'M05001-C05', 'M05001-C06', 'M05001-C08']);
    expect(porId.get('M05001-C08')).toMatchObject({ value: 60, valorTexto: '60 reportes', itemStyle: { areaColor: PALETA.colores['--qx-mapa-sec-6'] } });
    // El 0 publicado: neutro «Sin reportes», nunca el primer paso de la rampa, y sin rótulo.
    const cero = porId.get('M05001-C03')!;
    expect(cero).toMatchObject({ value: 0, valorTexto: 'Sin reportes', nota: '0 reportes publicados en el periodo', label: { show: false } });
    expect(cero.itemStyle.areaColor).toBe(PALETA.colores['--qx-mapa-cero']);
    expect(cero.itemStyle.areaColor).not.toBe(PALETA.colores['--qx-mapa-sec-1']);
    expect(cero.itemStyle.decal).toBeUndefined();
    expect(porId.get('M05001-C05')?.itemStyle.areaColor).toBe(PALETA.colores['--qx-mapa-sec-1']);
    const oculta = porId.get('M05001-C04')!;
    expect(oculta).toMatchObject({ value: null, valorTexto: 'Oculto por privacidad (n < 5)' });
    expect(oculta.itemStyle.areaColor).toBe(PALETA.colores['--qx-mapa-suprimido']);
    expect(oculta.itemStyle.decal?.color).toBe(PALETA.colores['--qx-mapa-suprimido-trama']);
    expect(porId.get('M05001-C01')?.itemStyle.decal).toBeUndefined();
    expect(JSON.stringify(serie.data)).not.toMatch(/latitud|ubicacion|reporte_id/);

    const tasas = opcionMapaTerritorial({ nombreMapa: 'x', geo: GEOJSON_COMUNAS, respuesta, clasificacion: clasificar(respuesta, 'aprobacion'), paleta: PALETA }) as typeof opcion;
    const sinDato = tasas.series[0]!.data.find((d) => d.name === 'M05001-C05')!;
    expect(sinDato).toMatchObject({ valorTexto: 'Sin dato', nota: 'Menos de 5 decisiones publicadas', itemStyle: { areaColor: PALETA.colores['--qx-mapa-sin-datos'] } });
    expect(tasas.series[0]!.data.find((d) => d.name === 'M05001-C03')).toMatchObject({ valorTexto: 'Sin reportes', itemStyle: { areaColor: PALETA.colores['--qx-mapa-cero'] } });

    const nombreLargo = { ...GEOJSON_COMUNAS, features: GEOJSON_COMUNAS.features.map((f, i) => (i ? f : { ...f, properties: { ...f.properties, nombre: 'Un nombre de comuna muy largo para la etiqueta' } })) };
    const larga = opcionMapaTerritorial({ nombreMapa: 'x', geo: nombreLargo, respuesta, clasificacion, paleta: PALETA }) as typeof opcion;
    expect(larga.series[0]!.data[0]!.label.formatter).toBe('Un nombre de comuna m…');
  });

  it('rótulos sin solape: en orden de valor, el que choca con uno ya puesto se descarta; al crecer el mapa caben más', () => {
    const [c1, c2, c3] = GEOJSON_COMUNAS.features;
    const candidatos = [
      { id: c1!.id, texto: 'Comuna sintética 1', cp: c1!.properties.cp },
      { id: 'mismo-sitio', texto: 'Otro nombre', cp: c1!.properties.cp },
      { id: c2!.id, texto: 'Comuna sintética 2', cp: c2!.properties.cp },
      { id: c3!.id, texto: 'C3', cp: c3!.properties.cp },
    ];
    expect([...rotulosSinSolape(candidatos, GEOJSON_COMUNAS)]).toEqual(['M05001-C01', 'M05001-C02', 'M05001-C03']);
    // En un mapa pequeño los rótulos de celdas vecinas se tocan: queda el primero y el corto que no choca.
    expect([...rotulosSinSolape(candidatos, GEOJSON_COMUNAS, 200)]).toEqual(['M05001-C01', 'M05001-C03']);
    expect(rotulosSinSolape([], { ...GEOJSON_COMUNAS, features: [] }).size).toBe(0);
  });

  it('un territorio sin geometría conserva su id como nombre; el rótulo corto quita «Corregimiento de»', () => {
    const otros = { ...GEOJSON_COMUNAS, features: Array.from({ length: 3 }, (_, i) => ({ ...GEOJSON_COMUNAS.features[0]!, id: `M05001-C${i + 10}` })) };
    const respuesta = mapaComunas();
    const opcion = opcionMapaTerritorial({ nombreMapa: 'x', geo: otros, respuesta, clasificacion: clasificar(respuesta, 'reportes'), paleta: PALETA }) as {
      series: { data: { nombre: string; tipo: string }[] }[];
    };
    expect(opcion.series[0]!.data[0]).toMatchObject({ nombre: 'M05001-C01', tipo: '' });
    expect(etiquetaCorta('Corregimiento de San Sebastián de Palmitas')).toBe('San Sebastián de Palm…');
    expect(etiquetaCorta('Corregimiento de Altavista')).toBe('Altavista');
    expect(etiquetaCorta('El Poblado')).toBe('El Poblado');
  });

  it('tooltip: valor primero, nombre y tipo después, todo escapado; nada sin datos de región', () => {
    expect(formatearTooltipTerritorio({ data: { nombre: 'A<b>', tipo: 'Comuna', valorTexto: '12 reportes', nota: '' } })).toBe('<strong>12 reportes</strong><br>A&lt;b&gt; · Comuna');
    expect(formatearTooltipTerritorio({ data: { nombre: 'B', tipo: 'Barrio', valorTexto: 'Sin dato', nota: 'Motivo "x"' } })).toBe(
      '<strong>Sin dato</strong><br>B · Barrio<br><span>Motivo &quot;x&quot;</span>',
    );
    expect(formatearTooltipTerritorio({ data: { nombre: 'C' } })).toBe('<strong></strong><br>C · ');
    expect(formatearTooltipTerritorio(null)).toBe('');
    expect(formatearTooltipTerritorio({ data: {} })).toBe('');
    expect(escaparHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  it('resumen del mapa en texto: alcance, métrica, periodo, orígenes, ocultos y el mayor', () => {
    const respuesta = mapaComunas(['real', 'simulado']);
    const resumen = resumenMapaTerritorial(respuesta, clasificar(respuesta, 'reportes'), NOMBRES, 'las comunas de Medellín');
    expect(resumen).toBe(
      'Mapa de las comunas de Medellín coloreado por reportes, del 2026-08-29 al 2026-09-27, con orígenes reales, simulados: 8 territorios. ' +
        '1 sin reportes. 2 con la cifra oculta por privacidad. Mayor valor: Comuna sintética 8, 60 reportes.',
    );
    const vacio = mapaComunasPocosReales();
    expect(resumenMapaTerritorial(vacio, clasificar(vacio, 'variacion'), NOMBRES, 'x')).not.toContain('Mayor valor');
    const sinOcultos = { ...respuesta, territorios: respuesta.territorios.filter((t) => !t.suprimido), meta: { ...respuesta.meta, territorios_total: 6 } };
    expect(resumenMapaTerritorial(sinOcultos, clasificar(sinOcultos, 'reportes'), NOMBRES, 'x')).not.toContain('oculta');
    expect(resumenMapaTerritorial(respuesta, clasificar(respuesta, 'variacion'), NOMBRES, 'x')).not.toContain('sin reportes');
  });
});

describe('mapa territorial: tabla y CSV', () => {
  it('tabla: de más a menos reportes, lo oculto nombrado, derivadas formateadas o vacías', () => {
    const filas = filasTablaTerritorios(mapaComunas(), NOMBRES);
    expect(COLUMNAS_TERRITORIOS.map((c) => c.clave)).toEqual(['territorio', 'reportes', 'anterior', 'variacion', 'densidad', 'aprobacion', 'descarte', 'codigo']);
    expect(filas[0]).toEqual({
      territorio: 'Comuna sintética 8',
      reportes: 60,
      anterior: 50,
      variacion: '+20 %',
      densidad: '49',
      aprobacion: 0.75,
      descarte: 0.05,
      codigo: 'C.02 (50 %)',
    });
    const oculta = filas.find((f) => f['territorio'] === 'Comuna sintética 4')!;
    expect(oculta).toMatchObject({ reportes: 'Oculto por privacidad', anterior: 5, variacion: null, densidad: null, codigo: null });
    expect(filas.slice(-2).map((f) => f['territorio'])).toEqual(['Comuna sintética 4', 'Comuna sintética 7']);
    // Una fila suprimida no imprime derivadas aunque llegaran (defensa en profundidad; verificarMapa ya las rechaza).
    const conDerivadas = { ...mapaComunas(), territorios: [filaBase({ n: null, suprimido: true })] };
    expect(filasTablaTerritorios(conDerivadas, NOMBRES)[0]).toMatchObject({ reportes: 'Oculto por privacidad', variacion: null, densidad: null, aprobacion: null, descarte: null, codigo: null });
    expect(construirCsv(conDerivadas, NOMBRES, { alcance: 'x', fuentes: [], licenciaConjunto: 'CC BY-SA 4.0', generadoEn: new Date(0) })).toContain('M05001-C01,Comuna sintética 1,oculto por privacidad,8,,,,,,,real');
    const sinParticipacion = filasTablaTerritorios({ ...mapaComunas(), territorios: [filaBase({ participacion_principal: null })] }, NOMBRES);
    expect(sinParticipacion[0]?.['codigo']).toBe('C.02 (0 %)');
  });

  it('celdas CSV RFC 4180 a salvo de fórmulas', () => {
    expect(celdaCsv(null)).toBe('');
    expect(celdaCsv(0.5)).toBe('0.5');
    expect(celdaCsv('El Poblado')).toBe('El Poblado');
    expect(celdaCsv('Belén, "La Mota"')).toBe('"Belén, ""La Mota"""');
    expect(celdaCsv('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(celdaCsv('-1')).toBe("'-1");
  });

  it('CSV con metadatos (periodo, orígenes, insignia, aviso de mezcla, filtros, k, fuentes, licencia) y solo lo publicado', () => {
    const respuesta = mapaComunas(['real', 'simulado']);
    const conFiltros = { ...respuesta, meta: { ...respuesta.meta, filtros: { estados: ['aprobado' as const], codigos: ['C.02'], tipos_vehiculo: null } } };
    const csv = construirCsv(conFiltros, NOMBRES, {
      alcance: 'Comunas y corregimientos de Medellín',
      fuentes: GEOJSON_COMUNAS.meta.fuentes,
      licenciaConjunto: 'CC BY-SA 4.0',
      generadoEn: new Date('2026-09-28T12:00:00Z'),
    });
    expect(csv.startsWith('\uFEFF# Mapa territorial QTPillo')).toBe(true);
    const lineas = csv.replace('\uFEFF', '').trimEnd().split('\r\n');
    expect(lineas).toContain('# Orígenes: Reales, Simulados');
    expect(lineas).toContain('# Insignia: Origen: Reales + Simulados');
    expect(lineas).toContain(`# AVISO: ${AVISO_MEZCLA}`);
    expect(lineas).toContain('# Filtros: estados aprobado; códigos C.02; vehículos todos');
    expect(lineas.some((l) => l.startsWith('# Privacidad: k = 5; toda cifra entre 1 y 4'))).toBe(true);
    expect(lineas.filter((l) => l.startsWith('# Fuente: '))).toHaveLength(3);
    expect(lineas.find((l) => l.startsWith('# Fuente: ') && l.includes('CC BY 4.0'))).toContain('(https://creativecommons.org/licenses/by/4.0/deed.es)');
    expect(lineas.filter((l) => l.startsWith('# Fuente: ') && l.includes('(https://creativecommons.org/licenses/by-sa/4.0/deed.es)'))).toHaveLength(2);
    expect(lineas).toContain('# Licencia del conjunto derivado: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/deed.es)');
    expect(lineas.some((l) => l.startsWith('# Modificaciones: geometrías simplificadas'))).toBe(true);
    const otraLicencia = construirCsv(mapaComunas(), NOMBRES, { alcance: 'x', fuentes: [], licenciaConjunto: 'Otra', generadoEn: new Date(0) });
    expect(otraLicencia.split('\r\n')).toContain('# Licencia del conjunto derivado: Otra');
    expect(lineas).toContain('# Generado: 2026-09-28T12:00:00.000Z');
    expect(lineas).toContain('id,territorio,reportes,reportes_periodo_anterior,variacion,densidad_km2,tasa_aprobacion,tasa_descarte,codigo_principal,participacion_principal,origenes');
    expect(lineas).toContain('M05001-C01,Comuna sintética 1,45,30,0.5,36.452,0.8,0.1111,C.02,0.4444,real+simulado');
    expect(lineas).toContain('M05001-C04,Comuna sintética 4,oculto por privacidad,5,,,,,,,real+simulado');
    // Las columnas de cuentas solo traen 0, al menos k o «oculto por privacidad».
    for (const linea of lineas.filter((l) => l.startsWith('M05001-'))) {
      for (const celda of linea.split(',').slice(2, 4)) expect(celda === 'oculto por privacidad' || Number(celda) === 0 || Number(celda) >= 5, celda).toBe(true);
    }

    const soloReales = construirCsv(mapaComunas(), NOMBRES, { alcance: 'x', fuentes: [], licenciaConjunto: 'CC BY-SA 4.0', generadoEn: new Date(0) });
    expect(soloReales).not.toContain('AVISO');
    expect(soloReales).not.toContain('Insignia');
  });

  it('nombre del archivo CSV con ciudad, nivel, padre y periodo', () => {
    expect(nombreArchivoCsv(mapaComunas())).toBe('mapa-territorial_05001_n2_2026-08-29_2026-09-27.csv');
    expect(nombreArchivoCsv(MAPA_BARRIOS_C14)).toBe('mapa-territorial_05001_n3_M05001-C14_2026-08-29_2026-09-27.csv');
  });
});

describe('mapa territorial: errores MAPT-*', () => {
  it('traduce rol, filtros, inexistentes, forma y el resto sin mostrar el texto crudo', () => {
    expect(traducirErrorTerritorial({ code: '42501', message: 'mapa_territorial_no_autorizado: el mapa es de validacion' }).codigo).toBe('MAPT-AUT');
    expect(traducirErrorTerritorial({ message: 'mapa_territorial_no_autorizado' }).codigo).toBe('MAPT-AUT');
    expect(traducirErrorTerritorial({ code: '22023', message: 'rango_fechas_invalido' }).mensaje).toMatch(/rango de fechas/);
    expect(traducirErrorTerritorial({ code: '22023', message: 'origen_invalido' }).mensaje).toMatch(/origen/);
    expect(traducirErrorTerritorial({ code: '22023', details: 'codigo_invalido' }).mensaje).toMatch(/código/);
    expect(traducirErrorTerritorial({ code: '22023', message: 'padre_no_corresponde' })).toEqual({
      codigo: 'MAPT-FILTRO',
      mensaje: 'El nivel o el territorio elegidos no corresponden. Vuelve a la vista de la ciudad.',
    });
    expect(traducirErrorTerritorial({ code: '22023', message: 'estado_invalido' })).toEqual({ codigo: 'MAPT-FILTRO', mensaje: 'Hay un estado fuera del catálogo.' });
    expect(traducirErrorTerritorial({ code: '22023', message: 'tipo_vehiculo_invalido' })).toEqual({ codigo: 'MAPT-FILTRO', mensaje: 'Hay un tipo de vehículo fuera del catálogo.' });
    expect(traducirErrorTerritorial({ code: '22023', message: 'nivel_invalido' }).mensaje).toMatch(/nivel o el territorio/);
    expect(traducirErrorTerritorial({ code: '22023', message: 'otro_motivo' })).toEqual({
      codigo: 'MAPT-FILTRO',
      mensaje: 'Algún filtro del mapa no es válido. Revisa el periodo, los orígenes y los demás filtros.',
    });
    expect(traducirErrorTerritorial({ code: 'P0002', message: 'territorio_inexistente' }).codigo).toBe('MAPT-NOEX');
    expect(traducirErrorTerritorial(new ErrorFormaTerritorial('mapa_territorial.v1')).codigo).toBe('MAPT-FORMA');
    expect(traducirErrorTerritorial({ message: 'forma_inesperada: x' }).codigo).toBe('MAPT-FORMA');
    expect(traducirErrorTerritorial(new TypeError('Failed to fetch')).codigo).toBe('MAPT-RED');
    expect(traducirErrorTerritorial(null).codigo).toBe('MAPT-RED');
    expect(traducirErrorTerritorial({ message: 'boom' }).mensaje).not.toContain('boom');
  });
});
