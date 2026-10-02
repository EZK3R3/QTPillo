import type { Item } from '@contratos/generated/ts/retroalimentacion_expediente.v1';

import { FuncionNoDisponible } from '../../../compartido/clientes/rpc-contrato';
import { validarContraEsquema } from '../../../compartido/contratos/validador-esquema';
import {
  COLORES,
  ETIQUETA_CAMPO,
  ErrorContratoRetro,
  MENSAJE_RETRO,
  borradorInicial,
  claveObjetivo,
  construirSolicitud,
  erroresBorrador,
  esPlacaValida,
  infraccionCorregidaPropia,
  normalizarPlaca,
  opinionesVigentes,
  presentarItem,
  requiereValor,
  resumenRetro,
  traducirErrorRetro,
  valorCorregido,
  valorEnPalabras,
  vigentePropia,
  veredictosDe,
  type BorradorRetro,
  type CampoRetro,
  type ObjetivoRetro,
} from './retroalimentacion.logica';

/** Lógica pura de la retroalimentación del validador (DA-88): veredictos, editores, solicitud, lista y errores RET-*. */

const REPORTE = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const VEHICULO = '0b6f8e1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b';
const CLASIFICACION = '1c7a9f2b-4d3e-4f6a-9b0c-2d3e4f5a6b7c';
const HECHO = '2d8b0a3c-5e4f-4a7b-8c1d-3e4f5a6b7c8d';
const SCORE = '3e9c1b4d-6f5a-4b8c-9d2e-4f5a6b7c8d9e';
const ANTERIOR = '9c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';

const fila = (campo: CampoRetro, objetivo_tipo: ObjetivoRetro['objetivo_tipo'], objetivo_id: string): ObjetivoRetro => ({
  campo,
  objetivo_tipo,
  objetivo_id,
  objetivo_clave: null,
  objetivo_evidencia_id: null,
});
const PLACA = fila('placa', 'vehiculo', VEHICULO);
const INFRACCION = fila('infraccion', 'clasificacion', CLASIFICACION);
const borrador = (cambio: Partial<BorradorRetro> = {}): BorradorRetro => ({ ...borradorInicial('incorrecto'), ...cambio });

const item = (cambio: Partial<Item> = {}): Item => ({
  id: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  campo: 'placa',
  objetivo_tipo: 'vehiculo',
  objetivo_id: VEHICULO,
  objetivo_clave: null,
  objetivo_evidencia_id: null,
  fuente: 'ocr',
  veredicto: 'incorrecto',
  valor_sistema: null,
  valor_corregido: { placa: 'ABC12D' },
  placa_distancia: 1,
  placa_forma_valida: true,
  comentario: 'El OCR confundió la última letra.',
  es_propia: true,
  vigente: true,
  reemplaza_id: null,
  creado_en: '2026-10-01T14:00:00Z',
  anonimizada: false,
  ...cambio,
});

describe('veredictos y valor requerido por campo', () => {
  it('cada campo admite sus veredictos', () => {
    expect(veredictosDe('placa')).toEqual(['correcto', 'incorrecto', 'parcial', 'no_evaluable']);
    expect(veredictosDe('infraccion')).toHaveLength(4);
    expect(veredictosDe('vehiculo_objetivo')).toEqual(['correcto', 'incorrecto']);
    expect(veredictosDe('otro')).toEqual(['no_evaluable']);
    expect(veredictosDe('color')).toEqual(['correcto', 'incorrecto', 'no_evaluable']);
  });

  it('el valor corregido hace falta con incorrecto o parcial, salvo en señal y contexto', () => {
    expect(requiereValor('placa', 'incorrecto')).toBe(true);
    expect(requiereValor('infraccion', 'parcial')).toBe(true);
    expect(requiereValor('placa', 'correcto')).toBe(false);
    expect(requiereValor('placa', 'no_evaluable')).toBe(false);
    expect(requiereValor('senal', 'incorrecto')).toBe(false);
    expect(requiereValor('contexto', 'incorrecto')).toBe(false);
  });

  it('la placa se normaliza a mayúsculas sin espacios, puntos ni guiones y se valida con el patrón colombiano', () => {
    expect(normalizarPlaca(' abc-12.d_ ')).toBe('ABC12D');
    expect(esPlacaValida('ABC12D')).toBe(true);
    expect(esPlacaValida('ABC123')).toBe(true);
    expect(esPlacaValida('AB123C')).toBe(false);
    expect(esPlacaValida('abc12d')).toBe(false);
  });
});

describe('borrador y valor corregido', () => {
  it('el borrador inicial precarga solo valores del vocabulario', () => {
    expect(borradorInicial('correcto')).toMatchObject({ veredicto: 'correcto', placa: '', tipo: null, color: null, marca: '', codigo: null, hecho: null, comentario: '' });
    expect(borradorInicial('incorrecto', { placa: 'eom 273', tipo: 'moto', color: 'rojo', marca: 'Mazda', codigo: 'C.02', literal: 'a', hechoValor: 'anden' })).toMatchObject({
      placa: 'EOM273',
      tipo: 'moto',
      color: 'rojo',
      marca: 'Mazda',
      codigo: 'C.02',
      literal: 'a',
      hecho: 'anden',
    });
    expect(borradorInicial('incorrecto', { tipo: 'automovil', color: 'fucsia' })).toMatchObject({ tipo: null, color: null });
  });

  it('el valor corregido toma la forma del contrato según el campo', () => {
    expect(valorCorregido('placa', borrador({ placa: 'abc-12d' }))).toEqual({ placa: 'ABC12D' });
    expect(valorCorregido('placa', borrador({ placaIlegible: true }))).toEqual({ ilegible: true });
    expect(valorCorregido('tipo_vehiculo', borrador({ tipo: 'bus' }))).toEqual({ tipo: 'bus' });
    expect(valorCorregido('tipo_vehiculo', borrador())).toBeNull();
    expect(valorCorregido('color', borrador({ color: 'gris' }))).toEqual({ color: 'gris' });
    expect(valorCorregido('color', borrador())).toBeNull();
    expect(valorCorregido('marca', borrador({ marca: ' Renault ' }))).toEqual({ marca: 'Renault' });
    expect(valorCorregido('infraccion', borrador({ codigo: 'C.02', literal: 'a' }))).toEqual({ codigo: 'C.02', literal: 'a' });
    expect(valorCorregido('infraccion', borrador())).toBeNull();
    expect(valorCorregido('hecho_visual', borrador({ hechoIndeterminado: true }))).toEqual({ indeterminado: true });
    expect(valorCorregido('hecho_visual', borrador({ hecho: false }))).toEqual({ valor: false });
    expect(valorCorregido('hecho_visual', borrador())).toBeNull();
    expect(valorCorregido('evaluacion_autenticidad', borrador({ autenticidad: 'manipulada' }))).toEqual({ autenticidad: 'manipulada' });
    expect(valorCorregido('evaluacion_autenticidad', borrador())).toBeNull();
    expect(valorCorregido('senal', borrador())).toBeNull();
    expect(valorCorregido('vehiculo_objetivo', borrador())).toBeNull();
    expect(valorCorregido('placa', borrador({ veredicto: 'correcto', placa: 'ABC12D' }))).toBeNull();
  });

  it('dice en palabras lo que falta para guardar', () => {
    const mensajes = (campo: CampoRetro, b: BorradorRetro, literales: readonly string[] = []) => erroresBorrador(campo, b, () => literales).map((e) => e.campo);
    expect(mensajes('placa', borrador({ placa: 'AB1' }))).toEqual(['valor']);
    expect(mensajes('placa', borrador({ placa: 'ab c12d' }))).toEqual([]);
    expect(mensajes('placa', borrador({ placaIlegible: true }))).toEqual([]);
    expect(mensajes('tipo_vehiculo', borrador())).toEqual(['valor']);
    expect(mensajes('color', borrador())).toEqual(['valor']);
    expect(mensajes('marca', borrador({ marca: 'M' }))).toEqual(['valor']);
    expect(mensajes('marca', borrador({ marca: 'Mercedes-Benz' }))).toEqual([]);
    expect(mensajes('infraccion', borrador())).toEqual(['valor']);
    expect(mensajes('infraccion', borrador({ codigo: 'C.02' }), ['a', 'b'])).toEqual(['valor']);
    expect(mensajes('infraccion', borrador({ codigo: 'C.14' }))).toEqual([]);
    expect(mensajes('hecho_visual', borrador())).toEqual(['valor']);
    expect(mensajes('evaluacion_autenticidad', borrador())).toEqual(['valor']);
    expect(mensajes('vehiculo_objetivo', borrador({ veredicto: 'parcial' }))).toEqual(['veredicto']);
    expect(mensajes('placa', borrador({ veredicto: 'correcto', comentario: 'x'.repeat(501) }))).toEqual(['comentario']);
    expect(mensajes('otro', borradorInicial('no_evaluable'))).toEqual(['comentario']);
    expect(erroresBorrador('otro', { ...borradorInicial('no_evaluable'), comentario: 'Falta una foto' })).toEqual([]);
    expect(erroresBorrador('infraccion', borrador({ codigo: 'C.02' }))).toEqual([]);
  });
});

describe('solicitud de registrar_retroalimentacion', () => {
  it('lleva todas las propiedades (las que no aplican en null) y cumple retroalimentacion_solicitud.v1', async () => {
    const casos = [
      construirSolicitud(REPORTE, PLACA, borrador({ placa: 'abc 12d', comentario: '  ' }), null),
      construirSolicitud(REPORTE, PLACA, borrador({ placaIlegible: true }), ANTERIOR),
      construirSolicitud(REPORTE, INFRACCION, borrador({ codigo: 'C.02', literal: 'a', comentario: ' Era en zona amarilla ' }), null),
      construirSolicitud(REPORTE, INFRACCION, borradorInicial('correcto'), null),
      construirSolicitud(REPORTE, fila('color', 'vehiculo', VEHICULO), borrador({ color: 'marron' }), null),
      construirSolicitud(REPORTE, fila('marca', 'vehiculo', VEHICULO), borrador({ marca: 'Chevrolet' }), null),
      construirSolicitud(REPORTE, { campo: 'tipo_vehiculo', objetivo_tipo: 'reporte', objetivo_id: null, objetivo_clave: 'declarado', objetivo_evidencia_id: null }, borrador({ tipo: 'moto' }), null),
      construirSolicitud(REPORTE, fila('hecho_visual', 'hecho', HECHO), borrador({ hecho: 'calzada' }), null),
      construirSolicitud(REPORTE, fila('evaluacion_autenticidad', 'score', SCORE), borrador({ autenticidad: 'autentica' }), null),
    ];
    expect(casos[0]).toEqual({
      version: 1,
      reporte_id: REPORTE,
      campo: 'placa',
      objetivo_tipo: 'vehiculo',
      objetivo_id: VEHICULO,
      objetivo_clave: null,
      objetivo_evidencia_id: null,
      veredicto: 'incorrecto',
      valor_corregido: { placa: 'ABC12D' },
      comentario: null,
      reemplaza_id: null,
    });
    expect(casos[2]?.comentario).toBe('Era en zona amarilla');
    expect(casos[1]?.reemplaza_id).toBe(ANTERIOR);
    for (const solicitud of casos) {
      const r = await validarContraEsquema('retroalimentacion_solicitud.v1', solicitud);
      expect(r.errores, solicitud.campo).toEqual([]);
    }
  });
});

describe('lista del equipo', () => {
  it('ubica la opinión vigente propia y las vigentes del equipo sobre un objetivo', () => {
    const items = [
      item({ id: 'a', vigente: false }),
      item({ id: 'b' }),
      item({ id: 'c', es_propia: false }),
      item({ id: 'd', objetivo_id: CLASIFICACION, campo: 'infraccion', objetivo_tipo: 'clasificacion' }),
    ];
    expect(vigentePropia(items, PLACA)?.id).toBe('b');
    expect(vigentePropia(items, fila('placa', 'vehiculo', ANTERIOR))).toBeNull();
    expect(opinionesVigentes(items, PLACA).map((i) => i.id)).toEqual(['b', 'c']);
    expect(claveObjetivo(PLACA)).toBe(`placa|vehiculo|${VEHICULO}||`);
    expect(claveObjetivo({ campo: 'tipo_vehiculo', objetivo_tipo: 'reporte', objetivo_id: null, objetivo_clave: 'declarado', objetivo_evidencia_id: null })).toBe('tipo_vehiculo|reporte||declarado|');
  });

  it('la corrección propia vigente de la infracción precarga el código de la decisión', () => {
    const corregida = item({ campo: 'infraccion', objetivo_tipo: 'clasificacion', valor_corregido: { codigo: 'C.03', literal: null } });
    expect(infraccionCorregidaPropia([corregida])).toEqual({ codigo: 'C.03', literal: null });
    expect(infraccionCorregidaPropia([{ ...corregida, es_propia: false }])).toBeNull();
    expect(infraccionCorregidaPropia([{ ...corregida, vigente: false }])).toBeNull();
    expect(infraccionCorregidaPropia([{ ...corregida, valor_corregido: null, veredicto: 'correcto' }])).toBeNull();
    expect(infraccionCorregidaPropia([])).toBeNull();
  });

  it('cada valor del contrato en palabras', () => {
    expect(valorEnPalabras(null)).toBe('—');
    expect(valorEnPalabras({ placa: 'ABC12D' })).toBe('ABC12D');
    expect(valorEnPalabras({ ilegible: true })).toBe('Ilegible');
    expect(valorEnPalabras({ tipo: 'moto' })).toBe('Motocicleta');
    expect(valorEnPalabras({ color: 'marron' })).toBe('Marrón');
    expect(valorEnPalabras({ marca: 'Mazda' })).toBe('Mazda');
    expect(valorEnPalabras({ vehiculo_id: VEHICULO })).toBe('Otro vehículo del reporte');
    expect(valorEnPalabras({ ninguno: true })).toBe('Ningún vehículo detectado');
    expect(valorEnPalabras({ codigo: 'C.02', literal: 'a' })).toBe('C.02 literal a');
    expect(valorEnPalabras({ indeterminado: true })).toBe('Indeterminado');
    expect(valorEnPalabras({ autenticidad: 'no_determinable' })).toBe('No se puede determinar');
    expect(valorEnPalabras({ valor: true })).toBe('sí');
    expect(valorEnPalabras({ valor: false })).toBe('no');
    expect(valorEnPalabras({ valor: 3 })).toBe('3');
    expect(valorEnPalabras({} as never)).toBe('—');
    expect(COLORES).toHaveLength(14);
  });

  it('presenta cada opinión sin identificar a nadie: «Tú» u «Otra persona del equipo»', () => {
    const propia = presentarItem(item());
    expect(propia).toMatchObject({ autor: 'Tú', campo: ETIQUETA_CAMPO.placa, veredicto: 'Incorrecto', valor: 'ABC12D', vigente: true, anonimizada: false });
    expect(propia.fecha).toMatch(/2026/);
    expect(presentarItem(item({ es_propia: false, valor_corregido: null, veredicto: 'correcto' }))).toMatchObject({ autor: 'Otra persona del equipo', valor: null, veredicto: 'Correcto' });
    expect(JSON.stringify(presentarItem(item()))).not.toContain('validador');
  });

  it('resumen del apartado 7', () => {
    expect(resumenRetro(null, false)).toBe('No disponible en este entorno');
    expect(resumenRetro(null, true)).toBe('Sin consultar');
    expect(resumenRetro([item({ vigente: false })], true)).toBe('Sin retroalimentación registrada');
    expect(resumenRetro([item()], true)).toBe('1 opinión del equipo · 1 tuya');
    expect(resumenRetro([item(), item({ id: 'x' }), item({ id: 'y', es_propia: false })], true)).toBe('3 opiniones del equipo · 2 tuyas');
    expect(resumenRetro([item({ es_propia: false })], true)).toBe('1 opinión del equipo');
  });
});

describe('traducirErrorRetro', () => {
  it('traduce por la clave del mensaje de la base y, si no hay, por el código o la red', () => {
    const casos: readonly [unknown, string][] = [
      [{ code: '42501', message: 'retroalimentacion_no_autorizada: solo validación o administración' }, 'RET-ROL'],
      [{ code: '22023', message: 'retroalimentacion_contrato_invalido: la solicitud no cumple' }, 'RET-CONTRATO'],
      [{ code: 'P0001', message: 'retroalimentacion_objetivo_invalido: el vehiculo no es de este reporte' }, 'RET-OBJETIVO'],
      [{ code: 'P0001', message: 'retroalimentacion_estado_invalido: el reporte aun no tiene analisis' }, 'RET-ESTADO'],
      [{ code: 'P0001', message: 'retroalimentacion_autoevaluacion: nadie opina sobre su propio reporte' }, 'RET-AUTOR'],
      [{ code: '22023', message: 'retroalimentacion_valor_invalido: placa fuera de forma' }, 'RET-VALOR'],
      [{ code: 'P0001', message: 'retroalimentacion_desactualizada: hay una vigente' }, 'RET-DESACTUALIZADA'],
      [{ code: 'P0001', message: 'retroalimentacion_limite: 120 por hora' }, 'RET-LIMITE'],
      [new TypeError('Failed to fetch'), 'RET-RED'],
      [{ message: 'NetworkError when attempting to fetch resource.' }, 'RET-RED'],
      [{ code: '42501', message: 'permission denied for function registrar_retroalimentacion' }, 'RET-ROL'],
      [new FuncionNoDisponible('registrar_retroalimentacion'), 'RET-NO-DISPONIBLE'],
      [new ErrorContratoRetro(['/items/0 falta id']), 'RET-CONTRATO'],
      [{ code: 'XX000', message: 'otra_clave: algo' }, 'RET-SERVIDOR'],
      [null, 'RET-SERVIDOR'],
      ['texto', 'RET-SERVIDOR'],
    ];
    for (const [error, codigo] of casos) expect(traducirErrorRetro(error).codigo, JSON.stringify(error)).toBe(codigo);
    expect(traducirErrorRetro(null).mensaje).toBe(MENSAJE_RETRO['RET-SERVIDOR']);
    expect(new ErrorContratoRetro().detalle).toEqual([]);
    expect(new ErrorContratoRetro().name).toBe('ErrorContratoRetro');
  });
});
