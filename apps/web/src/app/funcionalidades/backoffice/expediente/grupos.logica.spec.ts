import { scoreCardSintetica } from '../../../compartido/ui/score-card.fixtures';
import { ORIGINAL, SCORE, expedienteCompleto } from './expediente.fixtures';
import {
  GRUPOS,
  IDS_GRUPOS,
  alternarGrupo,
  alternarTodos,
  conGrupo,
  definicionGrupo,
  estadoDeVista,
  estadoUniforme,
  grupoDeAtajo,
  grupoDeDestino,
  resumenesGrupos,
  todosAbiertos,
} from './grupos.logica';
import {
  ETIQUETA_ALERTA,
  alertasChips,
  alertasPrimerVistazo,
  desfaseCaptura,
  detalleRecibido,
  etiquetaChipDesfase,
  tiempoRelativo,
} from './resumen.logica';

/** RA-08: ocho apartados con ancla, atajo y resumen; Detallada = todos abiertos. RA-05/RA-06: cabecera y chips. */

describe('grupos del expediente', () => {
  it('ocho grupos en orden, con sus anclas #exp-*, atajos 1–8 y dos columnas', () => {
    expect(IDS_GRUPOS).toEqual(['guia', 'infraccion', 'vehiculo', 'evaluacion', 'analisis', 'decisiones', 'retroalimentacion', 'registros']);
    expect(GRUPOS.map((g) => g.ancla)).toEqual(['exp-guia', 'exp-infraccion', 'exp-vehiculo', 'exp-score', 'exp-analisis', 'exp-decisiones', 'exp-retro', 'exp-registros']);
    expect(GRUPOS.map((g) => g.atajo)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(definicionGrupo('registros').titulo).toBe('Registros RUNT y SIMIT');
    expect(GRUPOS.filter((g) => g.columna === 2).map((g) => g.id)).toEqual(['analisis', 'decisiones', 'retroalimentacion', 'registros']);
    expect(definicionGrupo('vehiculo').titulo).toBe('Vehículo y captura');
    expect(GRUPOS.filter((g) => g.columna === 1).map((g) => g.id)).toEqual(['guia', 'infraccion', 'vehiculo', 'evaluacion']);
    expect(definicionGrupo('evaluacion').titulo).toBe('Evaluación de la evidencia');
  });

  it('atajos: 1–8 llevan a su grupo; otra tecla no', () => {
    expect(grupoDeAtajo('1')).toBe('guia');
    expect(grupoDeAtajo('4')).toBe('evaluacion');
    expect(grupoDeAtajo('7')).toBe('retroalimentacion');
    expect(grupoDeAtajo('8')).toBe('registros');
    expect(grupoDeAtajo('9')).toBeNull();
    expect(grupoDeAtajo('0')).toBeNull();
  });

  it('estado por vista y «expandir/contraer todo»', () => {
    expect(todosAbiertos(estadoDeVista('detallada'))).toBe(true);
    expect(Object.values(estadoDeVista('simplificada')).some(Boolean)).toBe(false);
    const uno = alternarGrupo(estadoUniforme(false), 'vehiculo');
    expect(uno.vehiculo).toBe(true);
    expect(uno.guia).toBe(false);
    expect(todosAbiertos(alternarTodos(uno))).toBe(true);
    expect(Object.values(alternarTodos(estadoUniforme(true))).some(Boolean)).toBe(false);
    const mismo = estadoUniforme(true);
    expect(conGrupo(mismo, 'guia', true)).toBe(mismo);
    expect(conGrupo(mismo, 'guia', false).guia).toBe(false);
  });

  it('el destino de una alerta abre el grupo de su detalle', () => {
    expect(grupoDeDestino('exp-cadena')).toBe('analisis');
    expect(grupoDeDestino('exp-captura')).toBe('vehiculo');
    expect(grupoDeDestino('exp-vehiculo')).toBe('vehiculo');
    expect(grupoDeDestino('exp-score')).toBe('evaluacion');
    expect(grupoDeDestino('exp-evidencia')).toBeNull();
    expect(grupoDeDestino('cabecera')).toBeNull();
  });

  it('resúmenes de una línea con lo esencial', () => {
    const r = resumenesGrupos(expedienteCompleto());
    expect(r.guia).toContain('En revisión');
    expect(r.infraccion).toBe('C.14 · C.02 literal a · 2 propuestas · regla sin cotejar · contexto con datos de prueba');
    expect(r.vehiculo).toBe('Automóvil · la placa todavía no se ha leído · 3 fuentes coinciden');
    expect(r.evaluacion).toBe('Sin evaluación vigente · archivos: coinciden');
    expect(r.analisis).toBe('Versión 1 · Terminado · cadena íntegra (2 eventos)');
    expect(r.decisiones).toBe('Todavía no hay decisiones humanas');
    expect(r.retroalimentacion).toBe('Sin retroalimentación registrada');
    // El expediente lo reemplaza con el estado de la ficha integrada.
    expect(r.registros).toBe('Consultando RUNT y SIMIT…');
  });

  it('resúmenes con score, decisión, lecturas que fallan y cadena rota', () => {
    const base = expedienteCompleto();
    const r = resumenesGrupos({
      ...base,
      score: { id: SCORE, card: scoreCardSintetica([ORIGINAL], [92]) },
      decisiones: [{ id: 'd1', accion: 'rechazar', categoria: 'otro', codigo: null, literal: null, motivo: 'Motivo sintético.', creadoEn: '2026-09-14T16:00:00Z', via: 'api' }],
      contexto: { datos: null, disponible: false },
      traza: { datos: null, disponible: false },
      integridad: { integra: false, eventos: 2, primeraRuptura: 2, hashCabeza: 'c'.repeat(64) },
      originales: base.originales.map((o) => ({ ...o, hashCoincide: false })),
      vehiculos: [{ id: 'v1', evidenciaId: ORIGINAL, esObjetivo: true, bbox: null, tipoVehiculo: 'moto', placa: 'abc12d', placaLegible: true, placaConfianza: 0.9, intentoEstado: 'obtenida' }],
    });
    expect(r.evaluacion).toMatch(/^92\/100 · Revisión alta · archivos: no coinciden$/);
    expect(r.decisiones).toBe('1 decisión · última: Rechazar');
    expect(r.infraccion).toContain('contexto no disponible');
    expect(r.analisis).toBe('trazabilidad no disponible · cadena rota');
    expect(r.vehiculo).toContain('placa ABC12D');
    expect(r.vehiculo).toContain('las fuentes no coinciden');
    expect(r.vehiculo).not.toContain('clip');
    expect(resumenesGrupos({ ...base, tieneClip: true }).vehiculo).toMatch(/ · con clip de video$/);

    const sinCard = resumenesGrupos({ ...base, score: { id: SCORE, card: null } });
    expect(sinCard.evaluacion).toContain('SC-FORMA');
    const recurrente = resumenesGrupos({ ...base, score: { id: SCORE, card: null }, reporte: { ...base.reporte, errorAnalisisRecurrente: true } });
    expect(recurrente.evaluacion).toContain('corrida anterior');
    const confirmado = resumenesGrupos({ ...base, propuestas: [{ ...base.propuestas[0]!, id: 'h', fuente: 'humano' }] });
    expect(confirmado.infraccion).toMatch(/^Confirmada: C\.02 literal a/);
    const vacio = resumenesGrupos({ ...base, propuestas: [], traza: { datos: { corridas: [], etapas: [], neurocnt: null }, disponible: true }, integridad: null });
    expect(vacio.infraccion).toContain('Sin propuesta de código');
    expect(vacio.analisis).toBe('sin corridas visibles · cadena sin verificar');
  });
});

describe('resúmenes: fuentes y archivos en los extremos', () => {
  it('una sola fuente, sin fuentes, sin originales y archivos sin cotejar', () => {
    const base = expedienteCompleto();
    const unaFuente = resumenesGrupos({ ...base, hechos: { datos: [], disponible: true }, reporte: { ...base.reporte, metadatos: null } });
    expect(unaFuente.vehiculo).toContain('una sola fuente');
    const sinFuentes = resumenesGrupos({ ...base, hechos: { datos: [], disponible: true }, reporte: { ...base.reporte, metadatos: null, tipoDeclarado: null } });
    expect(sinFuentes.vehiculo).toMatch(/^Tipo sin determinar · .* · sin fuentes$/);
    expect(resumenesGrupos({ ...base, originales: [] }).evaluacion).toContain('sin originales');
    expect(resumenesGrupos({ ...base, originales: base.originales.map((o) => ({ ...o, hashCoincide: null })) }).evaluacion).toContain('archivos: sin cotejar');
    expect(resumenesGrupos({ ...base, reporte: { ...base.reporte, estado: 'zz' as never } }).guia).toBe('Estado desconocido');
    const comparacion = (resultado: 'coincide' | 'discrepa') => ({
      color: { observado: 'rojo', registral: resultado === 'coincide' ? 'rojo' : 'blanco', resultado },
      marca: { observado: null, registral: 'Mazda', resultado: 'indeterminado' as const },
      clase: null,
      fuente_ficha: 'mock',
    });
    const vehiculo = (resultado: 'coincide' | 'discrepa') => [{ id: 'v1', evidenciaId: ORIGINAL, esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa: null, placaLegible: true, placaConfianza: null, intentoEstado: 'no_intentada' as const, comparacionVehiculo: comparacion(resultado) }];
    expect(resumenesGrupos({ ...base, vehiculos: vehiculo('discrepa') }).vehiculo).toContain('difiere del registro');
    expect(resumenesGrupos({ ...base, vehiculos: vehiculo('coincide') }).vehiculo).toContain('registro sin diferencias');
  });
});

describe('cabecera y chips de alertas', () => {
  it('chip de desfase solo con aviso o alarma', () => {
    expect(etiquetaChipDesfase(desfaseCaptura('2026-09-14T13:57:00Z', '2026-09-14T14:00:00Z'))).toBeNull();
    expect(etiquetaChipDesfase(desfaseCaptura('2026-09-06T03:00:00Z', '2026-09-14T14:00:00Z'))).toBe('Desfase de 8 días 11 h');
    expect(etiquetaChipDesfase(desfaseCaptura('2026-09-14T15:00:00Z', '2026-09-14T14:00:00Z'))).toBe('Fecha posterior a la recepción');
    expect(etiquetaChipDesfase(desfaseCaptura(null, '2026-09-14T14:00:00Z'))).toBeNull();
  });

  it('tiempo relativo desde la recepción, sin inventar fechas', () => {
    const ahora = Date.parse('2026-09-17T14:00:00Z');
    expect(tiempoRelativo('2026-09-17T13:59:30Z', ahora)).toBe('ahora');
    expect(tiempoRelativo('2026-09-17T13:55:00Z', ahora)).toBe('hace 5 minutos');
    expect(tiempoRelativo('2026-09-17T11:00:00Z', ahora)).toBe('hace 3 horas');
    expect(tiempoRelativo('2026-09-16T13:00:00Z', ahora)).toBe('ayer');
    expect(tiempoRelativo('2026-09-14T14:00:00Z', ahora)).toBe('hace 3 días');
    expect(tiempoRelativo('2026-06-10T14:00:00Z', ahora)).toBe('hace 3 meses');
    expect(tiempoRelativo('2024-09-10T14:00:00Z', ahora)).toBe('hace 2 años');
    expect(tiempoRelativo('2026-09-18T14:00:00Z', ahora)).toBe('ahora');
    expect(tiempoRelativo('no-es-fecha', ahora)).toBeNull();
    expect(tiempoRelativo(null, ahora)).toBeNull();
  });

  it('globo del dato «recibido»: recibido (servidor), fecha del dispositivo y su desfase', () => {
    const f = (iso: string | null) => `[${iso}]`;
    expect(detalleRecibido('2026-09-14T14:00:00Z', '2026-09-14T13:57:00Z', f)).toBe(
      'Recibido por el sistema: [2026-09-14T14:00:00Z] · Fecha indicada por el dispositivo: [2026-09-14T13:57:00Z] · Difiere de la recepción en 3 min',
    );
    expect(detalleRecibido('2026-09-14T14:00:00Z', null, f)).toBe('Recibido por el sistema: [2026-09-14T14:00:00Z] · Sin fecha indicada por el dispositivo');
  });

  it('los chips no repiten el desfase (vive en la cabecera) y cada categoría tiene su texto corto', () => {
    const base = expedienteCompleto();
    const alertas = alertasPrimerVistazo({ ...base, score: null, reporte: { ...base.reporte, capturadoEn: '2026-09-06T03:00:00Z' } }, {}, []);
    expect(alertas.map((a) => a.categoria)).toEqual(['desfase', 'score-no-utilizable']);
    expect(alertasChips(alertas).map((a) => a.categoria)).toEqual(['score-no-utilizable']);
    for (const etiqueta of Object.values(ETIQUETA_ALERTA)) expect(etiqueta.length).toBeGreaterThan(5);
  });
});
