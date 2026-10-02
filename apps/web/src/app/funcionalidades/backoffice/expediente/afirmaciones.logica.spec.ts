import { scoreCardSintetica } from '../../../compartido/ui/score-card.fixtures';
import { leerGuardrails } from '../propuestas.logica';
import { HECHOS, ORIGINAL, PICO_PLACA, SCORE, expedienteCompleto, motorPicoPlaca, propuesta } from './expediente.fixtures';
import {
  SIN_PROPUESTA,
  afirmacionRegistro,
  comparacionDeTipos,
  lineaPicoPlaca,
  objetivosAfirmaciones,
  tarjetasAfirmacion,
  type TarjetaAfirmacion,
  type TipoTarjeta,
} from './afirmaciones.logica';
import type { ComparacionVehiculo } from './comparacion-vehiculo.logica';
import { explicarPicoPlaca } from './picoplaca.logica';

/**
 * RA-07: panel de afirmaciones (infracción, vehículo y placa, hechos, evaluación con los umbrales del card, cadena y
 * pico y placa en una línea); sin dato la tarjeta dice «Sin propuesta» y no desaparece. Cada afirmación corregible
 * lleva su objetivo tipado para la retroalimentación.
 */

const PICO = explicarPicoPlaca(motorPicoPlaca().motor, PICO_PLACA, '2026-09-15T13:42:07Z');
const porTipo = (tarjetas: readonly TarjetaAfirmacion[], tipo: TipoTarjeta) => tarjetas.find((t) => t.tipo === tipo) as TarjetaAfirmacion;
const VEHICULO = { id: 'v1', evidenciaId: ORIGINAL, esObjetivo: true, bbox: [0.1, 0.1, 0.3, 0.3], tipoVehiculo: 'carro', placa: 'eom273', placaLegible: true, placaConfianza: 0.93, intentoEstado: 'obtenida' } as const;

describe('tarjetasAfirmacion', () => {
  it('orden fijo y pico y placa solo cuando aplica', () => {
    const d = expedienteCompleto();
    expect(tarjetasAfirmacion(d, {}, PICO).map((t) => t.tipo)).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'hechos', 'cadena', 'picoplaca']);
    expect(tarjetasAfirmacion(d, {}, null).map((t) => t.tipo)).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'hechos', 'cadena']);
    expect(tarjetasAfirmacion(d, {}, PICO).map((t) => t.grupo)).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'vehiculo', 'analisis', 'infraccion']);
  });

  it('infracción: la propuesta preferida con código, literal, fuente, confianza y objetivo de clasificación', () => {
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto(), {}, PICO), 'infraccion');
    expect(t.titulo).toBe('Infracción propuesta');
    const [a] = t.afirmaciones;
    expect(a).toMatchObject({ valor: 'C.14', fuente: 'Regla consultada', confianza: 1, tono: 'aviso' });
    expect(a?.marcas).toEqual(['Regla sin cotejar', '1 código propuesto más']);
    expect(a?.objetivo).toEqual({ campo: 'infraccion', objetivo_tipo: 'clasificacion', objetivo_id: 'p-motor', objetivo_clave: null, objetivo_evidencia_id: null });
    expect(a?.sistema).toEqual({ codigo: 'C.14', literal: null });

    const solo = porTipo(tarjetasAfirmacion(expedienteCompleto({ propuestas: [propuesta({ guardrails: leerGuardrails({ texto_en_imagen: true }) })] }), {}, null), 'infraccion');
    expect(solo.afirmaciones[0]).toMatchObject({ valor: 'C.02 literal a', descripcion: 'Estacionar un vehículo en sitios prohibidos (sintético).', fuente: 'Análisis visual adicional', confianza: 0.84, tono: 'aviso' });
    expect(solo.afirmaciones[0]?.marcas).toEqual(['Alertas en la propuesta']);
  });

  it('infracción propuesta desde el clip de video: se afirma, pero sin objetivo de clasificación', () => {
    const video = propuesta({ id: 'pv-1', fuente: 'motor_video', codigo: 'C.03', literal: null, confianza: 0.97 });
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto({ propuestas: [video] }), {}, null), 'infraccion');
    expect(t.afirmaciones[0]).toMatchObject({ valor: 'C.03', fuente: 'Propuesta para revisión humana', confianza: 0.97, objetivo: null, sistema: null });
    expect(objetivosAfirmaciones([t])).toEqual([]);
  });

  it('infracción confirmada por la persona: sin objetivo (no se retroalimenta una decisión)', () => {
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto({ propuestas: [propuesta({ id: 'h', fuente: 'humano', confianza: 1 })] }), {}, null), 'infraccion');
    expect(t.titulo).toBe('Infracción confirmada');
    expect(t.afirmaciones[0]).toMatchObject({ valor: 'C.02 literal a', fuente: 'Validación humana', tono: 'ok', objetivo: null });
  });

  it('sin propuesta utilizable la tarjeta no desaparece y explica por qué', () => {
    const sin = porTipo(tarjetasAfirmacion(expedienteCompleto({ propuestas: [] }), {}, null), 'infraccion');
    expect(sin.vacia).toBe(true);
    expect(sin.mensajeVacio).toContain('no propuso un código');
    const invalidas = porTipo(tarjetasAfirmacion(expedienteCompleto({ propuestas: [propuesta({ esquemaValido: false })] }), {}, null), 'infraccion');
    expect(invalidas.vacia).toBe(true);
    expect(invalidas.mensajeVacio).toContain('Ninguna propuesta cumple su esquema');
    expect(SIN_PROPUESTA).toBe('Sin propuesta');
  });

  it('vehículo: tipo con el cotejo de fuentes y placa con su confianza; objetivos de vehiculos_reporte', () => {
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto({ vehiculos: [VEHICULO] }), {}, null), 'vehiculo');
    const [tipo, placa] = t.afirmaciones;
    expect(tipo).toMatchObject({ valor: 'Automóvil', descripcion: '4 fuentes coinciden', tono: 'ok' });
    expect(tipo?.objetivo).toEqual({ campo: 'tipo_vehiculo', objetivo_tipo: 'vehiculo', objetivo_id: 'v1', objetivo_clave: null, objetivo_evidencia_id: null });
    expect(tipo?.sistema).toEqual({ tipo: 'carro' });
    expect(placa).toMatchObject({ valor: 'EOM273', formato: 'placa', confianza: 0.93, fuente: 'Lectura automática de la placa' });
    expect(placa?.objetivo).toEqual({ campo: 'placa', objetivo_tipo: 'vehiculo', objetivo_id: 'v1', objetivo_clave: null, objetivo_evidencia_id: null });
    expect(placa?.sistema?.placa).toBeTruthy();
  });

  it('vehículo sin lectura del análisis: tipo declarado como objetivo del reporte y placa con su estado real', () => {
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto(), {}, null), 'vehiculo');
    expect(t.afirmaciones[0]?.objetivo).toEqual({ campo: 'tipo_vehiculo', objetivo_tipo: 'reporte', objetivo_id: null, objetivo_clave: 'declarado', objetivo_evidencia_id: null });
    expect(t.afirmaciones[1]).toMatchObject({ valor: 'La placa todavía no se ha leído', formato: 'texto', objetivo: null });

    const discrepa = porTipo(tarjetasAfirmacion(expedienteCompleto({ vehiculos: [{ ...VEHICULO, tipoVehiculo: 'moto' }] }), {}, null), 'vehiculo');
    expect(discrepa.afirmaciones[0]).toMatchObject({ descripcion: 'Las fuentes no coinciden en el tipo', tono: 'aviso' });

    const base = expedienteCompleto();
    const nada = porTipo(
      tarjetasAfirmacion({ ...base, hechos: { datos: [], disponible: true }, reporte: { ...base.reporte, tipoDeclarado: null, metadatos: null } }, {}, null),
      'vehiculo',
    );
    expect(nada.vacia).toBe(true);
    const fallo = porTipo(tarjetasAfirmacion(expedienteCompleto({ vehiculosConsultaFallida: true }), {}, null), 'vehiculo');
    expect(fallo.afirmaciones[1]?.valor).toBe('No pudimos consultar la lectura de placa en este momento');
  });

  it('vehículo con una sola fuente, sin fuentes con la lectura fallida y sin objetivo para el tipo', () => {
    const base = expedienteCompleto();
    const una = porTipo(tarjetasAfirmacion({ ...base, hechos: { datos: [], disponible: true }, reporte: { ...base.reporte, metadatos: null } }, {}, null), 'vehiculo');
    expect(una.afirmaciones[0]).toMatchObject({ descripcion: 'Una sola fuente', tono: 'neutro' });
    const ninguna = porTipo(
      tarjetasAfirmacion({ ...base, vehiculosConsultaFallida: true, hechos: { datos: [], disponible: true }, reporte: { ...base.reporte, metadatos: null, tipoDeclarado: null } }, {}, null),
      'vehiculo',
    );
    expect(ninguna.afirmaciones[0]).toMatchObject({ valor: 'Tipo sin determinar', descripcion: 'Sin fuentes', objetivo: null });
  });

  it('cadena con archivos sin cotejar y firmas verificando o comprobadas', () => {
    const base = expedienteCompleto();
    const custodia = [...base.custodia, { secuencia: 3, accion: 'decision_registrada', actorTipo: 'validador', ocurridoEn: '2026-09-14T16:00:00Z', hash: 'd'.repeat(64), firmado: true }];
    const verificando = porTipo(tarjetasAfirmacion({ ...base, custodia, originales: base.originales.map((o) => ({ ...o, hashCoincide: null })) }, {}, null), 'cadena');
    expect(verificando.afirmaciones.map((a) => [a.clave, a.valor, a.tono])).toEqual([
      ['integridad', 'Íntegra', 'ok'],
      ['cotejo', 'Sin cotejar', 'neutro'],
      ['firmas', '0 de 1', 'neutro'],
    ]);
    expect(verificando.afirmaciones[2]?.descripcion).toBe('Verificando en este navegador');
    const comprobada = porTipo(tarjetasAfirmacion({ ...base, custodia }, { 3: { estado: 'valida', kid: 'k', huella: 'h', motor: null } }, null), 'cadena');
    expect(comprobada.afirmaciones[2]).toMatchObject({ valor: '1 de 1', descripcion: 'Comprobadas en este navegador', tono: 'ok' });
  });

  it('comparación registral en una línea: lo que difiere, coincide o sin cotejo; la ficha simulada se dice', () => {
    const comparacion = (color: 'coincide' | 'discrepa' | 'indeterminado', marca: 'coincide' | 'discrepa' | 'indeterminado', fuente = 'mock'): ComparacionVehiculo => ({
      color: { observado: 'rojo', registral: color === 'coincide' ? 'rojo' : 'blanco', resultado: color },
      marca: { observado: marca === 'indeterminado' ? null : 'Mazda', registral: marca === 'discrepa' ? 'Renault' : 'Mazda', resultado: marca },
      clase: null,
      fuente_ficha: fuente,
    });
    expect(afirmacionRegistro(null)).toBeNull();
    expect(afirmacionRegistro(comparacion('discrepa', 'discrepa'))).toMatchObject({
      clave: 'registro',
      valor: 'Color: rojo ≠ blanco · Marca: Mazda ≠ Renault',
      descripcion: 'Observado frente al registro simulado: revisa la evidencia; no demuestra falsedad',
      tono: 'aviso',
      objetivo: null,
    });
    expect(afirmacionRegistro(comparacion('coincide', 'indeterminado', 'runt'))).toMatchObject({ valor: 'Coincide con el registro', descripcion: 'Color (registro)', tono: 'ok' });
    expect(afirmacionRegistro(comparacion('indeterminado', 'indeterminado'))).toMatchObject({ valor: 'Sin cotejo registral', tono: 'neutro' });
    const conRegistro = porTipo(tarjetasAfirmacion(expedienteCompleto({ vehiculos: [{ ...VEHICULO, comparacionVehiculo: comparacion('discrepa', 'coincide') }] }), {}, null), 'vehiculo');
    expect(conRegistro.afirmaciones.map((a) => a.clave)).toEqual(['tipo', 'placa', 'registro']);
    expect(conRegistro.afirmaciones[2]?.valor).toBe('Color: rojo ≠ blanco');
    expect(afirmacionRegistro(comparacion('discrepa', 'coincide'), ['color', 'marca'])).toBeNull();
    expect(afirmacionRegistro(comparacion('discrepa', 'coincide'), ['color'])).toMatchObject({ valor: 'Coincide con el registro', descripcion: 'Marca (registro simulado)' });
  });

  it('color y marca observados por el modelo de visión: afirmaciones propias con objetivo el vehículo y su cotejo', () => {
    const comparacion = (color: 'coincide' | 'discrepa' | 'indeterminado', marca: 'coincide' | 'discrepa' | 'indeterminado', fuente = 'mock'): ComparacionVehiculo => ({
      color: { observado: 'rojo', registral: color === 'coincide' ? 'rojo' : 'blanco', resultado: color },
      marca: { observado: marca === 'indeterminado' ? null : 'Mazda', registral: marca === 'discrepa' ? 'Renault' : 'Mazda', resultado: marca },
      clase: null,
      fuente_ficha: fuente,
    });
    const observado = { ...VEHICULO, colorObs: 'Marrón ', colorObsConf: 0.81, marcaObs: 'mazda', marcaObsConf: null, comparacionVehiculo: comparacion('discrepa', 'coincide') };
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto({ vehiculos: [observado] }), {}, null), 'vehiculo');
    expect(t.afirmaciones.map((a) => a.clave)).toEqual(['tipo', 'placa', 'color', 'marca']);
    const [, , color, marca] = t.afirmaciones;
    expect(color).toMatchObject({
      rotulo: 'Color observado',
      valor: 'Marrón',
      fuente: 'Análisis de imagen',
      confianza: 0.81,
      tono: 'aviso',
      descripcion: 'En el registro simulado: blanco · revisa la evidencia; no demuestra falsedad',
      objetivo: { campo: 'color', objetivo_tipo: 'vehiculo', objetivo_id: 'v1', objetivo_clave: null, objetivo_evidencia_id: null },
      sistema: { color: 'marron' },
    });
    expect(marca).toMatchObject({ rotulo: 'Marca observada', valor: 'Mazda', descripcion: 'Coincide con el registro simulado', tono: 'neutro', sistema: { marca: 'mazda' } });
    const sinCotejo = porTipo(tarjetasAfirmacion(expedienteCompleto({ vehiculos: [{ ...VEHICULO, colorObs: 'rojo', marcaObs: '  ' }] }), {}, null), 'vehiculo');
    expect(sinCotejo.afirmaciones.map((a) => [a.clave, a.descripcion])).toEqual([
      ['tipo', expect.any(String)],
      ['placa', null],
      ['color', null],
    ]);
    const indeterminado = porTipo(
      tarjetasAfirmacion(expedienteCompleto({ vehiculos: [{ ...VEHICULO, colorObs: 'rojo', comparacionVehiculo: comparacion('indeterminado', 'indeterminado', 'runt') }] }), {}, null),
      'vehiculo',
    );
    expect(indeterminado.afirmaciones.map((a) => [a.clave, a.descripcion])).toContainEqual(['color', 'Sin cotejo registral']);
    expect(indeterminado.afirmaciones.at(-1)).toMatchObject({ clave: 'registro', valor: 'Sin cotejo registral', objetivo: null });
  });

  it('hechos clave con su objetivo; sin hechos o sin lectura, mensaje honesto', () => {
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto(), {}, null), 'hechos');
    expect(t.afirmaciones.map((a) => [a.rotulo, a.valor, a.confianza])).toEqual([['Posición del vehículo', 'sobre el andén', 0.91]]);
    expect(t.afirmaciones[0]?.objetivo).toEqual({ campo: 'hecho_visual', objetivo_tipo: 'hecho', objetivo_id: 'h-posicion', objetivo_clave: null, objetivo_evidencia_id: null });
    expect(t.afirmaciones[0]?.sistema).toEqual({ hechoClave: 'vehiculo.posicion', hechoValor: 'anden' });
    const indeterminado = porTipo(tarjetasAfirmacion(expedienteCompleto({ hechos: { datos: [{ ...HECHOS[0]!, indeterminado: true, valor: null }], disponible: true } }), {}, null), 'hechos');
    expect(indeterminado.afirmaciones[0]).toMatchObject({ valor: 'indeterminado', confianza: null });
    expect(porTipo(tarjetasAfirmacion(expedienteCompleto({ hechos: { datos: [], disponible: true } }), {}, null), 'hechos').vacia).toBe(true);
    const sinLectura = porTipo(tarjetasAfirmacion(expedienteCompleto({ hechos: { datos: [], disponible: false } }), {}, null), 'hechos');
    expect(sinLectura.mensajeVacio).toContain('No pudimos consultar');
  });

  it('evaluación: medidor con los umbrales del card (nunca constantes), banda y objetivo del score', () => {
    const card = { ...scoreCardSintetica([ORIGINAL], [62]), umbral_bajo: 30, umbral_alto: 80, decision_umbral: 'revisar' as const, score: 62 };
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto({ score: { id: SCORE, card } }), {}, null), 'evaluacion');
    const [a] = t.afirmaciones;
    expect(a?.formato).toBe('medidor');
    expect(a?.medidor).toEqual({ valor: 62, umbralBajo: 30, umbralAlto: 80, etiqueta: 'Revisión media', tono: 'warning' });
    expect(a?.valor).toBe('62/100');
    expect(a?.tono).toBe('aviso');
    expect(a?.objetivo).toEqual({ campo: 'evaluacion_autenticidad', objetivo_tipo: 'score', objetivo_id: SCORE, objetivo_clave: null, objetivo_evidencia_id: null });

    const sugerida = porTipo(tarjetasAfirmacion(expedienteCompleto({ score: { id: SCORE, card: { ...card, revision_sugerida: true } } }), {}, null), 'evaluacion');
    expect(sugerida.afirmaciones[0]?.marcas).toEqual(['Revisión sugerida']);
  });

  it('evaluación sin score, inválida o de una corrida anterior', () => {
    expect(porTipo(tarjetasAfirmacion(expedienteCompleto(), {}, null), 'evaluacion').vacia).toBe(true);
    const invalida = porTipo(tarjetasAfirmacion(expedienteCompleto({ score: { id: SCORE, card: null } }), {}, null), 'evaluacion');
    expect(invalida.afirmaciones[0]).toMatchObject({ valor: 'No se puede usar', tono: 'alarma', objetivo: null });
    const base = expedienteCompleto({ score: { id: SCORE, card: scoreCardSintetica([ORIGINAL], [80]) } });
    const recurrente = porTipo(tarjetasAfirmacion({ ...base, reporte: { ...base.reporte, errorAnalisisRecurrente: true } }, {}, null), 'evaluacion');
    expect(recurrente.afirmaciones[0]?.valor).toBe('Score de una corrida anterior');
  });

  it('cadena: integridad, cotejo de archivos y firmas comprobadas; data-integra', () => {
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto(), {}, null), 'cadena');
    expect(t.integra).toBe(true);
    expect(t.afirmaciones.map((a) => [a.clave, a.valor, a.tono])).toEqual([
      ['integridad', 'Íntegra', 'ok'],
      ['cotejo', 'Coinciden', 'ok'],
    ]);
    const base = expedienteCompleto();
    const firmada = porTipo(
      tarjetasAfirmacion(
        {
          ...base,
          integridad: { integra: false, eventos: 3, primeraRuptura: 3, hashCabeza: 'd'.repeat(64) },
          custodia: [...base.custodia, { secuencia: 3, accion: 'decision_registrada', actorTipo: 'validador', ocurridoEn: '2026-09-14T16:00:00Z', hash: 'd'.repeat(64), firmado: true }],
        },
        { 3: { estado: 'invalida', kid: null, huella: null, motor: null } },
        null,
      ),
      'cadena',
    );
    expect(firmada.integra).toBe(false);
    expect(firmada.afirmaciones[0]).toMatchObject({ valor: 'Rota', tono: 'alarma' });
    expect(firmada.afirmaciones[2]).toMatchObject({ clave: 'firmas', valor: '0 de 1', tono: 'alarma' });
    const sinVerificar = porTipo(tarjetasAfirmacion(expedienteCompleto({ integridad: null, originales: [] }), {}, null), 'cadena');
    expect(sinVerificar.integra).toBeNull();
    expect(sinVerificar.afirmaciones.map((a) => a.valor)).toEqual(['Sin verificar']);
  });

  it('pico y placa en una línea', () => {
    expect(PICO).not.toBeNull();
    expect(lineaPicoPlaca(PICO!)).toBe('Dígito 7 · Mar 15: restringe 7, 8 de 06:00–20:00 · captura dentro de la franja · aplica según la regla');
    const t = porTipo(tarjetasAfirmacion(expedienteCompleto(), {}, PICO), 'picoplaca');
    expect(t.afirmaciones[0]?.marcas).toEqual(['Regla sin cotejar']);
    expect(t.afirmaciones[0]?.tono).toBe('aviso');
    expect(lineaPicoPlaca({ ...PICO!, digito: null, semana: [], barra: null, aplica: null, exento: true })).toBe('Dígito sin informar · vehículo exento');
  });

  it('objetivos listos para la retroalimentación (sin duplicados de la cadena ni del pico y placa)', () => {
    const tarjetas = tarjetasAfirmacion(expedienteCompleto({ vehiculos: [VEHICULO], score: { id: SCORE, card: scoreCardSintetica([ORIGINAL], [80]) } }), {}, PICO);
    expect(objetivosAfirmaciones(tarjetas).map((o) => o.campo)).toEqual(['infraccion', 'tipo_vehiculo', 'placa', 'evaluacion_autenticidad', 'hecho_visual']);
    for (const o of objetivosAfirmaciones(tarjetas)) {
      expect(o.objetivo_id?.length).toBeGreaterThan(0);
      expect(o.objetivo_clave).toBeNull();
      expect(o.objetivo_evidencia_id).toBeNull();
    }
  });

  it('comparación de tipos del expediente: las cuatro fuentes', () => {
    const c = comparacionDeTipos(expedienteCompleto({ vehiculos: [VEHICULO] }));
    expect(c.lecturas.map((l) => l.fuente)).toEqual(['declarado', 'dispositivo', 'analisis', 'neurocnt']);
    expect(c.consenso).toBe('automovil');
  });
});
