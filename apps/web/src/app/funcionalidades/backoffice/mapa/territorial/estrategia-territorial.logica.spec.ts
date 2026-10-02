import type { FilaTerritorio, MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { ResumenTerritorialV1 } from '@contratos/generated/ts/resumen_territorial.v1';

import {
  CELDAS_DIA_HORA,
  ESTADOS_POR_DECIDIR,
  ORDEN_TARJETAS,
  cambiosTerritorio,
  etiquetaCodigo,
  lecturaEstrategica,
  mismoCorteResumen,
  porcentaje,
  resumenCoherente,
  tarjetaCalidad,
  tarjetaConcentracion,
  tarjetaCuando,
  tarjetaFocos,
  tarjetaGestion,
  tarjetaInfracciones,
  tarjetaMejoran,
  tarjetaPredominante,
  tarjetaSinReportes,
  tarjetaVehiculos,
  textoCambio,
  verificarResumen,
  type AreasTerritorio,
} from './estrategia-territorial.logica';
import { CATALOGO_SINTETICO, GEOJSON_COMUNAS, RESUMEN_EJEMPLO, mapaComunas, metaResumenDe, repartirEntero, resumenDeMapa, resumenSintetico } from './mapa-territorial.fixtures';
import { ErrorFormaTerritorial } from './mapa-territorial.logica';

const NOMBRES = new Map(GEOJSON_COMUNAS.features.map((f) => [f.id, f.properties.nombre] as const));
const AREAS: AreasTerritorio = new Map(GEOJSON_COMUNAS.features.map((f) => [f.id, f.properties.area_km2] as const));
const RESUMEN = resumenDeMapa(mapaComunas());
const clonar = <T>(valor: T): T => JSON.parse(JSON.stringify(valor)) as T;

/** Agregado de las comunas sintéticas con las filas que se pidan (el resto de la meta, intacto). */
function conFilas(filas: readonly Partial<FilaTerritorio>[]): MapaTerritorialV1 {
  const base = mapaComunas();
  return {
    ...base,
    territorios: filas.map((f, i) => ({ ...base.territorios[0]!, id: `M05001-C${String(i + 1).padStart(2, '0')}`, codigo_principal: null, ...f })),
  };
}

describe('resumen del alcance: verificación (fallo cerrado)', () => {
  it('los fixtures sintéticos son coherentes y suman lo que dicen', () => {
    expect(resumenCoherente(RESUMEN_EJEMPLO)).toBe(true);
    expect(resumenCoherente(RESUMEN)).toBe(true);
    expect(RESUMEN.n).toBe(163);
    expect(RESUMEN.por_dia_hora).toHaveLength(CELDAS_DIA_HORA);
    expect(resumenCoherente(resumenSintetico(metaResumenDe(mapaComunas().meta), 0, 0))).toBe(true);
    expect(repartirEntero(10, [1, 1, 1])).toEqual([4, 3, 3]);
  });

  it('rechaza orígenes, códigos, estados, vehículos, celdas o decisiones que no cuadran', () => {
    const casos: [string, (r: ResumenTerritorialV1) => void][] = [
      ['orígenes fuera de orden', (r) => (r.meta.origenes = ['sin_origen', 'real'])],
      ['código repetido', (r) => (r.por_codigo[1]!.codigo = r.por_codigo[0]!.codigo)],
      ['códigos que no suman n', (r) => r.por_codigo[0]!.n++],
      ['códigos que no suman n_anterior', (r) => r.por_codigo[0]!.n_anterior++],
      ['un estado de menos', (r) => r.por_estado.pop()],
      ['estados fuera de orden', (r) => ([r.por_estado[0], r.por_estado[1]] = [r.por_estado[1]!, r.por_estado[0]!])],
      ['estados que no suman n', (r) => r.por_estado[0]!.n++],
      ['vehículos fuera de orden', (r) => ([r.por_tipo_vehiculo[0], r.por_tipo_vehiculo[7]] = [r.por_tipo_vehiculo[7]!, r.por_tipo_vehiculo[0]!])],
      ['vehículos que no suman n', (r) => r.por_tipo_vehiculo[0]!.n++],
      ['vehículos de menos', (r) => r.por_tipo_vehiculo.pop()],
      ['celdas de menos', (r) => r.por_dia_hora.pop()],
      ['celdas fuera de orden', (r) => (r.por_dia_hora[0]!.hora = 1)],
      ['celdas que no suman n', (r) => r.por_dia_hora[0]!.n++],
      ['más aprobados y rechazados que decididos', (r) => (r.decision.aprobados = r.decision.decididos + 1)],
      ['más decididos que reportes', (r) => (r.decision.decididos = r.n + 1)],
      ['mediana nula con decididos', (r) => (r.decision.mediana_horas = null)],
      ['p90 nulo con decididos', (r) => (r.decision.p90_horas = null)],
      ['mediana mayor que el p90', (r) => (r.decision.mediana_horas = 99)],
    ];
    for (const [nombre, romper] of casos) {
      const r = clonar(RESUMEN);
      romper(r);
      expect(resumenCoherente(r), nombre).toBe(false);
    }
  });

  it('verificarResumen acepta el ejemplo y rechaza el inválido o el descuadrado con ErrorFormaTerritorial', async () => {
    await expect(verificarResumen(RESUMEN_EJEMPLO)).resolves.toBe(RESUMEN_EJEMPLO);
    await expect(verificarResumen({ version: 1 })).rejects.toBeInstanceOf(ErrorFormaTerritorial);
    await expect(verificarResumen({ ...clonar(RESUMEN_EJEMPLO), n: RESUMEN_EJEMPLO.n + 1 })).rejects.toThrow('forma_inesperada: resumen_territorial.v1');
  });

  it('mismo corte: ciudad, nivel, padre, periodo, orígenes y filtros', () => {
    const mapa = mapaComunas();
    const meta = metaResumenDe(mapa.meta);
    expect(mismoCorteResumen(meta, mapa.meta)).toBe(true);
    for (const cambio of [{ ciudad_id: '05088' }, { nivel: 3 }, { padre_id: 'M05001' }, { desde: '2026-01-01' }, { hasta: '2026-12-31' }, { origenes: ['simulado'] }, { filtros: { ...meta.filtros, codigos: ['C.02'] } }]) {
      expect(mismoCorteResumen({ ...meta, ...cambio } as ResumenTerritorialV1['meta'], mapa.meta), JSON.stringify(cambio)).toBe(false);
    }
  });
});

describe('formatos de las tarjetas', () => {
  it('porcentaje con una cifra decimal por debajo del 10 %, etiquetas de código y cambio frente al periodo anterior', () => {
    expect([porcentaje(0), porcentaje(0.05), porcentaje(0.5), porcentaje(1)]).toEqual(['0 %', '5,0 %', '50 %', '100 %']);
    expect(etiquetaCodigo('sin_clasificar', CATALOGO_SINTETICO)).toBe('Sin clasificar');
    expect(etiquetaCodigo('C.02', CATALOGO_SINTETICO)).toBe('C.02 · Estacionar en sitios prohibidos (sintético)');
    expect(etiquetaCodigo('B.03', CATALOGO_SINTETICO)).toBe('B.03');
    expect([textoCambio(4, 0), textoCambio(3, 3), textoCambio(5, 2), textoCambio(1, 3), textoCambio(0, 0)]).toEqual([
      'nuevo en este periodo',
      'igual que el periodo anterior',
      '+3 vs periodo anterior',
      '−2 vs periodo anterior',
      'igual que el periodo anterior',
    ]);
  });
});

describe('tarjetas del agregado por territorio', () => {
  it('cambios: solo territorios con las dos cifras publicadas', () => {
    expect(cambiosTerritorio(mapaComunas(), NOMBRES).map((c) => [c.id, c.delta])).toEqual([
      ['M05001-C01', 15],
      ['M05001-C02', 0],
      ['M05001-C03', 0],
      ['M05001-C06', -15],
      ['M05001-C08', 10],
    ]);
  });

  it('focos emergentes: los que más suben, con «Nuevo» si no tenían reportes y «y N más» si el top se corta', () => {
    const focos = tarjetaFocos(mapaComunas(), NOMBRES);
    expect(focos).toMatchObject({ id: 'focos', fuente: 'agregado', cifra: '2', cifraDetalle: 'territorios suben frente al periodo anterior', vacio: null });
    expect(focos.grupos[0]!.items.map((i) => [i.clave, i.valor, i.detalle, i.barra, i.territorio])).toEqual([
      ['M05001-C01', '+15', '30 → 45 reportes', 1, true],
      ['M05001-C08', '+10', '50 → 60 reportes', 10 / 15, true],
    ]);
    const muchos = conFilas(Array.from({ length: 7 }, (_, i) => ({ n: 10 + i, n_anterior: i === 0 ? 0 : 5 })));
    const conNuevos = tarjetaFocos(muchos, NOMBRES);
    expect(conNuevos.cifraDetalle).toBe('territorios suben frente al periodo anterior (1 sin reportes antes)');
    expect(conNuevos.grupos[0]!.items).toHaveLength(5);
    expect(conNuevos.grupos[0]!.resto).toBe('y 2 más');
    expect(conNuevos.grupos[0]!.items.map((i) => [i.clave, i.valor, i.insignia])).toEqual([
      ['M05001-C07', '+11', null],
      ['M05001-C06', '+10', null],
      ['M05001-C01', '+10', 'Nuevo'],
      ['M05001-C05', '+9', null],
      ['M05001-C04', '+8', null],
    ]);
    expect(tarjetaFocos(conFilas([{ n: 10, n_anterior: 0 }]), NOMBRES)).toMatchObject({ cifraDetalle: 'territorio sube frente al periodo anterior (1 sin reportes antes)' });
    expect(tarjetaFocos(conFilas([{ n: 10, n_anterior: 0 }]), NOMBRES).grupos[0]!.items[0]!.insignia).toBe('Nuevo');
    expect(tarjetaFocos(conFilas([{ n: 1, n_anterior: 5 }]), NOMBRES)).toMatchObject({ cifra: null, vacio: 'Ningún territorio tiene más reportes que en el periodo anterior.', grupos: [] });
  });

  it('zonas que mejoran: las mayores reducciones; vacío honesto si ninguna baja', () => {
    const mejoran = tarjetaMejoran(mapaComunas(), NOMBRES);
    expect(mejoran).toMatchObject({ cifra: '1', cifraDetalle: 'territorio baja frente al periodo anterior' });
    expect(mejoran.grupos[0]!.items[0]).toMatchObject({ clave: 'M05001-C06', valor: '−15', detalle: '40 → 25 reportes', insignia: null });
    expect(tarjetaMejoran(conFilas([{ n: 3, n_anterior: 9 }, { n: 1, n_anterior: 9 }]), NOMBRES).cifraDetalle).toBe('territorios bajan frente al periodo anterior');
    expect(tarjetaMejoran(conFilas([{ n: 5, n_anterior: 1 }]), NOMBRES).vacio).toBe('Ningún territorio tiene menos reportes que en el periodo anterior.');
  });

  it('concentración 80/20: cuántos territorios reúnen el 80 % y los primeros, con «y N más»', () => {
    const c = tarjetaConcentracion(mapaComunas(), NOMBRES);
    expect(c).toMatchObject({ cifra: '3 de 8', cifraDetalle: 'territorios (38 %) reúnen el 80 % de los 149 reportes' });
    expect(c.grupos[0]!.items.map((i) => [i.clave, i.valor, i.detalle])).toEqual([
      ['M05001-C08', '60', '40 % del total'],
      ['M05001-C01', '45', '30 % del total'],
      ['M05001-C06', '25', '17 % del total'],
    ]);
    const parejos = tarjetaConcentracion(conFilas(Array.from({ length: 8 }, () => ({ n: 5 }))), NOMBRES);
    expect(parejos.cifra).toBe('7 de 8');
    expect(parejos.grupos[0]!.resto).toBe('y 2 más');
    expect(tarjetaConcentracion(conFilas([{ n: 50 }, { n: 1 }]), NOMBRES).cifraDetalle).toBe('territorio (50 %) reúne el 80 % de los 51 reportes');
    expect(tarjetaConcentracion(conFilas([{ n: 0 }, { n: null, suprimido: true }]), NOMBRES).vacio).toContain('no hay concentración que medir');
  });

  it('infracción predominante: en cuántos territorios manda cada código', () => {
    const p = tarjetaPredominante(mapaComunas(), CATALOGO_SINTETICO);
    expect(p).toMatchObject({ cifra: 'C.02', cifraDetalle: 'predomina en 3 de 5 territorios con reportes clasificados' });
    expect(p.grupos[0]!.items.map((i) => [i.clave, i.valor, i.territorio])).toEqual([
      ['C.02', '3 territorios', false],
      ['C.14', '1 territorio', false],
      ['C.24', '1 territorio', false],
    ]);
    expect(tarjetaPredominante(conFilas([{ n: 4, codigo_principal: null }]), []).vacio).toBe('Ningún territorio tiene reportes clasificados con estos filtros.');
  });

  it('zonas sin reportes: cuántas, qué parte del área y las más grandes', () => {
    const s = tarjetaSinReportes(mapaComunas(), NOMBRES, AREAS);
    expect(s).toMatchObject({ cifra: '1 de 8', cifraDetalle: 'territorios sin reportes: 13 % del área del alcance' });
    expect(s.grupos[0]).toMatchObject({ titulo: 'Las más grandes', resto: null });
    expect(s.grupos[0]!.items[0]).toMatchObject({ clave: 'M05001-C03', valor: '1,23 km²', territorio: true, barra: 1 });
    const grandes = tarjetaSinReportes(conFilas(Array.from({ length: 7 }, () => ({ n: 0 }))), NOMBRES, new Map([['M05001-C02', 20]]));
    expect(grandes.grupos[0]!.items[0]).toMatchObject({ clave: 'M05001-C02', valor: '20,0 km²' });
    expect(grandes.grupos[0]!.resto).toBe('y 2 más');
    const sinAreas = tarjetaSinReportes(conFilas([{ n: 0 }]), NOMBRES, new Map());
    expect(sinAreas.cifraDetalle).toBe('territorios sin reportes en el periodo');
    expect(sinAreas.grupos[0]!.items[0]!.barra).toBeNull();
    expect(tarjetaSinReportes(conFilas([{ n: 3 }]), NOMBRES, AREAS).vacio).toBe('Todos los territorios del alcance tienen reportes en el periodo.');
  });

  it('dónde revisar calidad: solo con 5 o más reportes, más descarte y menor aprobación', () => {
    const c = tarjetaCalidad(mapaComunas(), NOMBRES);
    expect(c).toMatchObject({ cifra: '5', cifraDetalle: 'territorios tienen datos suficientes para comparar sus tasas' });
    expect(c.nota).toBe('Solo territorios con 5 o más reportes: con menos, un solo caso mueve demasiado la tasa.');
    expect(c.grupos.map((g) => [g.titulo, g.items.map((i) => [i.clave, i.valor])])).toEqual([
      ['Más descarte por IA', [['M05001-C06', '20 %'], ['M05001-C01', '11 %'], ['M05001-C08', '5,0 %']]],
      ['Menor aprobación', [['M05001-C02', '50 %'], ['M05001-C06', '60 %'], ['M05001-C08', '75 %']]],
    ]);
    expect(c.grupos[0]!.items[0]!.detalle).toBe('descartados · 25 reportes');
    const uno = tarjetaCalidad(conFilas([{ n: 6, tasa_descarte: 0, tasa_aprobacion: null }]), NOMBRES);
    expect(uno.cifraDetalle).toBe('territorio tiene datos suficientes para comparar sus tasas');
    expect(uno.grupos.map((g) => [g.items.length, g.vacio])).toEqual([
      [0, 'Ninguno tiene reportes descartados.'],
      [0, 'Ninguno tiene reportes aprobados o rechazados todavía.'],
    ]);
    expect(tarjetaCalidad(conFilas([{ n: 4 }]), NOMBRES).vacio).toBe('Ningún territorio tiene 5 o más reportes con estos filtros.');
  });
});

describe('tarjetas del resumen del alcance', () => {
  it('infracciones más reportadas: peso, cambio frente al periodo anterior y «Sube»', () => {
    const t = tarjetaInfracciones(RESUMEN, CATALOGO_SINTETICO);
    expect(t).toMatchObject({ id: 'infracciones', fuente: 'resumen', cifra: 'C.02', cifraDetalle: '40 % de los 163 reportes · 3 códigos suben' });
    expect(t.grupos[0]!.items.map((i) => [i.clave, i.valor, i.detalle, i.insignia])).toEqual([
      ['C.02', '40 %', '65 reportes · −3 vs periodo anterior', null],
      ['C.24', '25 %', '41 reportes · +19 vs periodo anterior', 'Sube'],
      ['C.14', '15 %', '25 reportes · −5 vs periodo anterior', null],
      ['C.03', '9,8 %', '16 reportes · +1 vs periodo anterior', 'Sube'],
      ['sin_clasificar', '9,8 %', '16 reportes · +1 vs periodo anterior', 'Sube'],
    ]);
    expect(t.grupos[0]!.items[3]!.etiqueta).toBe('C.03 · Bloquear una calzada o intersección (sintético)');
    const seis = { ...RESUMEN, por_codigo: [...RESUMEN.por_codigo, { codigo: 'B.03', n: 0, n_anterior: 1 }] };
    expect(tarjetaInfracciones(seis, []).grupos[0]!.resto).toBeNull();
    const sinClasificar = { ...RESUMEN_EJEMPLO, por_codigo: [{ codigo: 'sin_clasificar', n: 30, n_anterior: 30 }] };
    expect(tarjetaInfracciones(sinClasificar, [])).toMatchObject({ cifra: 'Sin clasificar', cifraDetalle: '100 % de los 30 reportes' });
    const unoSube = { ...RESUMEN_EJEMPLO, por_codigo: [{ codigo: 'C.02', n: 30, n_anterior: 18 }] };
    expect(tarjetaInfracciones(unoSube, []).cifraDetalle).toBe('100 % de los 30 reportes · 1 código sube');
    const muchos = { ...RESUMEN_EJEMPLO, por_codigo: ['C.02', 'C.03', 'C.14', 'C.24', 'B.03', 'sin_clasificar'].map((codigo) => ({ codigo, n: 5, n_anterior: 3 })) };
    expect(tarjetaInfracciones(muchos, []).grupos[0]!.resto).toBe('y 1 más');
    expect(tarjetaInfracciones({ ...RESUMEN, n: 0, por_codigo: [] }, []).vacio).toBe('No hay reportes en el alcance con estos filtros.');
  });

  it('cuándo llegan: hora y día pico, franja, entre semana y fin de semana, y 24 barras', () => {
    const t = tarjetaCuando(RESUMEN);
    expect(t).toMatchObject({ cifra: '18–19 h', cifraDetalle: 'hora con más reportes: 40 reportes (25 %)', nota: 'Hora de recepción en Bogotá.' });
    expect(t.datos).toEqual([
      { etiqueta: 'Día con más reportes', valor: 'Lunes', detalle: '24 reportes (15 %)' },
      { etiqueta: 'Franja con más reportes', valor: 'Tarde (12–18 h)', detalle: '37 %' },
      { etiqueta: 'Entre semana', valor: '72 %', detalle: '117 reportes, de lunes a viernes' },
      { etiqueta: 'Fin de semana', valor: '28 %', detalle: '46 reportes, sábado y domingo' },
    ]);
    expect(t.horas).toHaveLength(24);
    expect(t.horas!.filter((h) => h.pico).map((h) => h.hora)).toEqual([18]);
    expect(t.horas![18]).toEqual({ hora: 18, etiqueta: '18 h', n: 40, proporcion: 1, pico: true });
    expect(t.horas![0]).toMatchObject({ n: 0, proporcion: 0 });
    expect(tarjetaCuando({ ...RESUMEN, n: 0 }).vacio).toBe('No hay reportes en el alcance con estos filtros.');
  });

  it('gestión: por decidir, aprobación, descarte por IA y tiempos; sin decisiones lo dice', () => {
    expect(ESTADOS_POR_DECIDIR).toEqual(['recibido', 'en_analisis', 'error_analisis', 'en_revision', 'devuelto']);
    const g = tarjetaGestion(RESUMEN);
    expect(g).toMatchObject({ cifra: '50', cifraDetalle: 'por decidir: 31 % de los 163 reportes' });
    expect(g.datos).toEqual([
      { etiqueta: 'Tasa de aprobación', valor: '73 %', detalle: '65 aprobados de 89 aprobados o rechazados' },
      { etiqueta: 'Descarte por IA', valor: '9,8 %', detalle: '16 reportes descartados por el análisis' },
      { etiqueta: 'Mediana hasta la decisión', valor: '9,5 h', detalle: 'sobre 97 reportes con decisión final' },
      { etiqueta: '9 de cada 10 se deciden antes de', valor: '30,2 h', detalle: 'percentil 90 del tiempo hasta la decisión' },
    ]);
    const sinDecisiones = clonar(RESUMEN);
    sinDecisiones.decision = { decididos: 0, aprobados: 0, rechazados: 0, mediana_horas: null, p90_horas: null };
    expect(tarjetaGestion(sinDecisiones).datos.map((d) => [d.valor, d.detalle])).toEqual([
      ['—', 'Aún no hay reportes aprobados ni rechazados'],
      ['9,8 %', '16 reportes descartados por el análisis'],
      ['—', 'Aún no hay reportes con decisión final'],
      ['—', null],
    ]);
    expect(tarjetaGestion({ ...RESUMEN, n: 0 }).vacio).toBe('No hay reportes en el alcance con estos filtros.');
  });

  it('vehículos: el tipo más reportado, el reparto y lo no declarado al final', () => {
    const v = tarjetaVehiculos(RESUMEN);
    expect(v).toMatchObject({ cifra: 'Moto', cifraDetalle: '40 % de los reportes' });
    expect(v.grupos[0]!.items.map((i) => [i.clave, i.detalle])).toEqual([
      ['moto', '65 reportes'],
      ['carro', '57 reportes'],
      ['taxi', '13 reportes'],
      ['bus', '7 reportes'],
      ['camion', '5 reportes'],
      ['otro', '5 reportes'],
      ['bicicleta', '3 reportes'],
      ['no_declarado', '8 reportes'],
    ]);
    const soloNoDeclarado = { ...RESUMEN_EJEMPLO, por_tipo_vehiculo: RESUMEN_EJEMPLO.por_tipo_vehiculo.map((f) => ({ ...f, n: f.tipo === 'no_declarado' ? 30 : 0 })) };
    expect(tarjetaVehiculos(soloNoDeclarado)).toMatchObject({ cifra: 'Sin tipo declarado', cifraDetalle: 'Ningún reporte del alcance declara el tipo de vehículo' });
    const sinNoDeclarado = { ...RESUMEN_EJEMPLO, por_tipo_vehiculo: RESUMEN_EJEMPLO.por_tipo_vehiculo.map((f) => ({ ...f, n: f.tipo === 'carro' ? 30 : 0 })) };
    expect(tarjetaVehiculos(sinNoDeclarado).grupos[0]!.items.map((i) => i.clave)).toEqual(['carro']);
    expect(tarjetaVehiculos({ ...RESUMEN, n: 0 }).vacio).toBe('No hay reportes en el alcance con estos filtros.');
  });
});

describe('lectura completa', () => {
  it('diez tarjetas en su orden; sin resumen, las suyas quedan pendientes con su título', () => {
    const completa = lecturaEstrategica({ mapa: mapaComunas(), nombres: NOMBRES, areas: AREAS, catalogo: CATALOGO_SINTETICO, resumen: RESUMEN });
    expect(completa.tarjetas.map((t) => t.id)).toEqual([...ORDEN_TARJETAS]);
    expect(completa.pendientes).toEqual([]);
    expect(completa.tarjetas.every((t) => t.cifra !== null && t.porQue.length > 0)).toBe(true);

    const sinResumen = lecturaEstrategica({ mapa: mapaComunas(), nombres: NOMBRES, areas: AREAS, catalogo: [], resumen: null });
    expect(sinResumen.pendientes).toEqual(['infracciones', 'cuando', 'gestion', 'vehiculos']);
    expect(sinResumen.tarjetas.find((t) => t.id === 'gestion')).toMatchObject({ titulo: 'Gestión de los reportes', fuente: 'resumen', cifra: null, vacio: null });
    expect(sinResumen.tarjetas.find((t) => t.id === 'focos')?.cifra).toBe('2');
  });
});
