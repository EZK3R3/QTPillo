import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';
import { vi } from 'vitest';

import { CatalogoService } from '../../funcionalidades/infracciones/catalogo.service';
import type { CiudadPicoPlaca, DiaNoHabil, ReglaPicoPlaca, TipoVehiculo } from '../../funcionalidades/infracciones/picoplaca';
import type { Infraccion, LiteralInfraccion, ParametroAnual, ValorComparendo } from '../../funcionalidades/infracciones/valores';
import { VERIFICACION_INTEGRA } from '../../funcionalidades/verificacion/verificacion.fixtures';
import { VerificacionService } from '../../funcionalidades/verificacion/verificacion.service';
import { EstadisticasPublicasService } from '../cifras/estadisticas-publicas.service';
import { MapaPlacas, bytesJson, ocultarDatosPersonales } from './asistente.logica';
import {
  HerramientasAsistente,
  argumentosInfracciones,
  argumentosPicoPlaca,
  argumentosVerificacion,
  buscarCiudad,
  nombreDia,
  pesos,
  resultadoCifras,
  resultadoInfracciones,
  resultadoPicoPlaca,
  resultadoVerificacion,
  type ArgumentosPicoPlaca,
} from './herramientas-asistente';

/** Datos sintéticos con la forma de las filas de la base. */
const P2026: ParametroAnual = { anio: 2026, smmlv: 1750905, valor_smldv: 58363.5, decreto: 'Decreto sintético 2026', fuente_url: null, vigente_desde: '2026-01-01' };
const infraccion = (codigo: string, descripcion: string, cuantia: number, extra: Partial<Infraccion> = {}): Infraccion => ({
  codigo,
  descripcion,
  categoria: codigo[0] as Infraccion['categoria'],
  cuantia_smldv: cuantia,
  articulo_cnt: 'Art. 131',
  inmoviliza: false,
  fuente_normativa: 'Ley 769 de 2002, art. 131',
  verificado: true,
  vigente: true,
  aplica: true,
  ...extra,
});
const INFRACCIONES: Infraccion[] = [
  infraccion('A.01', 'No transitar por la derecha', 4),
  infraccion('C.24', 'Conducir motocicleta sin observar las normas', 15, { inmoviliza: true }),
  infraccion('C.02', 'Estacionar un vehículo en sitios prohibidos', 15),
  infraccion('Z.99', 'Retirada', 1, { vigente: false }),
];
const LITERALES: LiteralInfraccion[] = [
  { codigo_infraccion: 'C.24', literal: 'e', descripcion: 'No utilizar el casco de seguridad', fuente_normativa: 'Ley 769', verificado: true, aplica: true },
  { codigo_infraccion: 'C.02', literal: 'a', descripcion: 'Sitio prohibido', fuente_normativa: 'Ley 769', verificado: true, aplica: true },
];
const VALORES: ValorComparendo[] = [
  {
    codigo_infraccion: 'C.02',
    anio: 2026,
    valor_teorico: 875452.5,
    valor_medios_electronicos: null,
    valor_descuento_50: 437726.25,
    valor_descuento_25: null,
    fuente_normativa: 'cálculo aritmético',
    verificado: true,
  },
];
const CATALOGO = { infracciones: INFRACCIONES, literales: LITERALES, parametros: [P2026], valores: VALORES };

const MEDELLIN: CiudadPicoPlaca = { codigo_dane: '05001', nombre: 'Medellín', timezone: 'America/Bogota' };
const BOGOTA: CiudadPicoPlaca = { codigo_dane: '11001', nombre: 'Bogotá D.C.', timezone: 'America/Bogota' };
const regla = (tipo: TipoVehiculo, dia: number, digitos: number[], extra: Partial<ReglaPicoPlaca> = {}): ReglaPicoPlaca => ({
  ciudad_id: '05001',
  tipo_vehiculo: tipo,
  vigente_desde: '2026-08-03',
  vigente_hasta: '2026-12-31',
  dia_semana: dia,
  posicion_digito: 'ultimo',
  digitos,
  hora_inicio: '05:00:00',
  hora_fin: '20:00:00',
  aplica_dias_no_habiles: false,
  exenciones: ['electrico', 'hibrido'],
  fuente_normativa: 'Fuente sintética',
  verificado: true,
  aplica: true,
  ...extra,
});
const REGLAS: ReglaPicoPlaca[] = [
  regla('carro', 1, [1, 7]),
  regla('carro', 2, [0, 3]),
  regla('carro', 3, [4, 6]),
  regla('carro', 4, [5, 9]),
  regla('carro', 5, [2, 8]),
  regla('moto', 1, [1, 7], { posicion_digito: 'primero' }),
];
const FESTIVOS: DiaNoHabil[] = [{ fecha: '2026-10-12', ciudad_id: null, descripcion: 'Día de la Raza', fuente_normativa: 'Ley 51/1983', verificado: true }];
const PICO = { ciudades: [BOGOTA, MEDELLIN], reglas: REGLAS, diasNoHabiles: FESTIVOS };
/** Martes 29-sep-2026, 10:00 en Bogotá. */
const AHORA = new Date('2026-09-29T15:00:00Z');
const args = (parcial: Partial<ArgumentosPicoPlaca> = {}): ArgumentosPicoPlaca => ({
  ciudad: 'medellin',
  tipo_vehiculo: 'carro',
  placa: null,
  digito: null,
  fecha: null,
  hora: null,
  ...parcial,
});

describe('revalidación de argumentos', () => {
  it('consultar_infracciones: codigo opcional X.NN y nada más', () => {
    expect(argumentosInfracciones({})).toEqual({ codigo: null });
    expect(argumentosInfracciones({ codigo: 'C.24' })).toEqual({ codigo: 'C.24' });
    expect(argumentosInfracciones({ codigo: 'c24' })).toBeNull();
    expect(argumentosInfracciones({ codigo: 24 })).toBeNull();
    expect(argumentosInfracciones({ codigo: 'C.24', extra: 1 })).toBeNull();
  });

  it('consultar_pico_y_placa: ciudad, tipo, marcador de placa (nunca la placa), dígito, fecha y hora', () => {
    expect(argumentosPicoPlaca({ ciudad: ' Medellín ' })).toEqual(args({ ciudad: 'Medellín' }));
    expect(argumentosPicoPlaca({ ciudad: 'Bogotá', tipo_vehiculo: 'moto', placa: '[PLACA_1]', digito: 0, fecha: '2026-02-28', hora: '23:59' })).toEqual(
      args({ ciudad: 'Bogotá', tipo_vehiculo: 'moto', placa: '[PLACA_1]', digito: 0, fecha: '2026-02-28', hora: '23:59' }),
    );
    for (const malo of [
      {},
      { ciudad: 'M' },
      { ciudad: 'x'.repeat(61) },
      { ciudad: 'Medellín', tipo_vehiculo: 'bicicleta' },
      { ciudad: 'Medellín', placa: 'ABC123' },
      { ciudad: 'Medellín', placa: 3 },
      { ciudad: 'Medellín', digito: 10 },
      { ciudad: 'Medellín', digito: '3' },
      { ciudad: 'Medellín', fecha: '2026-02-30' },
      { ciudad: 'Medellín', fecha: 20260228 },
      { ciudad: 'Medellín', fecha: '28/02/2026' },
      { ciudad: 'Medellín', hora: '24:00' },
      { ciudad: 'Medellín', hora: 10 },
      { ciudad: 'Medellín', ciudad2: 'x' },
    ]) {
      expect(argumentosPicoPlaca(malo), JSON.stringify(malo)).toBeNull();
    }
  });

  it('verificar_expediente: numero QTP-AAAA-NNNNNN', () => {
    expect(argumentosVerificacion({ numero: 'QTP-2026-000342' })).toEqual({ numero: 'QTP-2026-000342' });
    expect(argumentosVerificacion({ numero: 'qtp-2026-000342' })).toBeNull();
    expect(argumentosVerificacion({ numero: 'QTP-2026-000342', otro: true })).toBeNull();
  });
});

describe('catálogo de infracciones', () => {
  it('pesos con espacio normal', () => {
    expect(pesos(1423500)).toBe('$ 1.423.500');
    expect(pesos(null)).toBeNull();
  });

  it('sin código: los códigos del piloto primero y solo los vigentes', () => {
    const r = resultadoInfracciones(CATALOGO, null, AHORA);
    expect(r).toMatchObject({ disponible: true, anio: 2026, valor_smldv: '$ 58.364', total: 3 });
    expect((r['infracciones'] as { codigo: string }[]).map((i) => i.codigo)).toEqual(['C.02', 'C.24', 'A.01']);
  });

  it('con código: ficha con literales, cuantía, valor en pesos, descuentos, inmovilización y fuente', () => {
    expect(resultadoInfracciones(CATALOGO, 'C.02', AHORA)).toMatchObject({
      encontrado: true,
      codigo: 'C.02',
      literales: [{ literal: 'a', descripcion: 'Sitio prohibido' }],
      cuantia_smldv: 15,
      valor: '$ 875.453',
      valor_calculado: false,
      valor_medios_electronicos: null,
      valor_con_descuento_50: '$ 437.726',
      inmoviliza: false,
      fuente: 'cálculo aritmético',
      verificado: true,
    });
    // Sin fila de valores: se calcula (cuantía × SMLDV) y se rotula como calculado, sin verificar.
    expect(resultadoInfracciones(CATALOGO, 'C.24', AHORA)).toMatchObject({
      literales: [{ literal: 'e', descripcion: 'No utilizar el casco de seguridad' }],
      valor: '$ 875.453',
      valor_calculado: true,
      inmoviliza: true,
      fuente: 'Decreto sintético 2026',
      verificado: false,
    });
  });

  it('código inexistente o retirado: no encontrado con los códigos disponibles; sin parámetro del año, sin valores', () => {
    expect(resultadoInfracciones(CATALOGO, 'Z.99', AHORA)).toMatchObject({ encontrado: false, codigo: 'Z.99', codigos_disponibles: ['A.01', 'C.24', 'C.02'] });
    expect(resultadoInfracciones({ ...CATALOGO, parametros: [] }, 'C.02', AHORA)).toMatchObject({ anio: null, valor_smldv: null, valor: null });
    expect(resultadoInfracciones({ ...CATALOGO, parametros: [{ ...P2026, valor_smldv: null }] }, null, AHORA)['valor_smldv']).toBeNull();
  });
});

describe('pico y placa (con los motores de picoplaca.ts)', () => {
  it('buscarCiudad sin tildes ni mayúsculas, por inicio y por contenido', () => {
    expect(buscarCiudad(PICO.ciudades, 'MEDELLIN')).toBe(MEDELLIN);
    expect(buscarCiudad(PICO.ciudades, 'bogota')).toBe(BOGOTA);
    expect(buscarCiudad(PICO.ciudades, 'Bogotá D.C., Colombia')).toBe(BOGOTA);
    expect(buscarCiudad(PICO.ciudades, 'llín')).toBe(MEDELLIN);
    expect(buscarCiudad(PICO.ciudades, 'Cali')).toBeNull();
    expect(buscarCiudad(PICO.ciudades, '¿?')).toBeNull();
  });

  it('ciudad no reconocida: la lista de ciudades disponibles', () => {
    expect(resultadoPicoPlaca(PICO, args({ ciudad: 'Cali' }), null, AHORA)).toEqual({
      disponible: true,
      ciudad_reconocida: false,
      ciudades_disponibles: ['Bogotá D.C.', 'Medellín'],
    });
  });

  it('con la placa (resuelta en el dispositivo), ahora: aplica y el resultado lleva solo el marcador (AS-R08)', () => {
    const r = resultadoPicoPlaca(PICO, args({ placa: '[PLACA_1]' }), 'ABC123', AHORA);
    expect(r).toMatchObject({
      consulta: 'placa',
      placa: '[PLACA_1]',
      ciudad: 'Medellín',
      fecha: '2026-09-29',
      dia: 'martes',
      hora_consultada: '10:00',
      motivo: 'aplica',
      aplica_a_esa_hora: true,
      restringido_ese_dia: true,
      digito: 3,
      posicion_digito: 'ultimo',
      digitos_restringidos: [0, 3],
      franja: { inicio: '05:00', fin: '20:00' },
      dia_no_habil: null,
      exenciones: ['electrico', 'hibrido'],
      verificado: true,
    });
    expect(JSON.stringify(r)).not.toMatch(/ABC\s?-?123/);
  });

  it('con fecha y sin hora: dice si queda restringido ese día (dentro de la franja), sin «a esa hora»', () => {
    const r = resultadoPicoPlaca(PICO, args({ placa: '[PLACA_1]', fecha: '2026-09-30' }), 'ABC124', AHORA);
    expect(r).toMatchObject({ fecha: '2026-09-30', dia: 'miércoles', hora_consultada: null, aplica_a_esa_hora: null, restringido_ese_dia: true, motivo: 'fuera_de_horario' });
    expect(resultadoPicoPlaca(PICO, args({ placa: '[PLACA_1]', fecha: '2026-10-12' }), 'ABC121', AHORA)).toMatchObject({ motivo: 'dia_no_habil', dia_no_habil: 'Día de la Raza', restringido_ese_dia: false });
    expect(resultadoPicoPlaca(PICO, args({ placa: '[PLACA_1]', tipo_vehiculo: 'moto' }), 'ABC123', AHORA)).toMatchObject({ motivo: 'placa_invalida' });
  });

  it('con un dígito: usa la posición de la regla del día; hora sin fecha es la de hoy', () => {
    expect(resultadoPicoPlaca(PICO, args({ digito: 3, hora: '21:30' }), null, AHORA)).toMatchObject({
      consulta: 'digito',
      fecha: '2026-09-29',
      hora_consultada: '21:30',
      motivo: 'fuera_de_horario',
      aplica_a_esa_hora: false,
      restringido_ese_dia: true,
      digito: 3,
    });
    expect(resultadoPicoPlaca(PICO, args({ digito: 5, fecha: '2026-10-03' }), null, AHORA)).toMatchObject({ motivo: 'dia_sin_restriccion', franja: null, digitos_restringidos: [] });
  });

  it('sin placa ni dígito: la semana con los dígitos y la franja de cada día', () => {
    const r = resultadoPicoPlaca(PICO, args({ fecha: '2026-10-14' }), null, AHORA);
    expect(r).toMatchObject({ consulta: 'semana', tipo_regulado: true, fuente: 'Fuente sintética', verificado: true });
    const semana = r['semana'] as { fecha: string; dia: string; digitos: number[]; franja: unknown; dia_no_habil: string | null }[];
    expect(semana.map((d) => d.dia)).toEqual(['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']);
    expect(semana[0]).toEqual({ fecha: '2026-10-12', dia: 'lunes', digitos: [1, 7], posicion_digito: 'ultimo', franja: { inicio: '05:00', fin: '20:00' }, dia_no_habil: 'Día de la Raza' });
    expect(semana[6]).toMatchObject({ digitos: [], franja: null, dia_no_habil: null });
    expect(resultadoPicoPlaca(PICO, args({ tipo_vehiculo: 'bus' }), null, AHORA)).toMatchObject({ tipo_regulado: false, verificado: false, fuente: null, exenciones: [] });
    expect(nombreDia(8)).toBe('');
  });
});

describe('verificación pública y cifras', () => {
  it('resumen público de la verificación: estado para el público, cadena, sellos y firma', () => {
    const r = resultadoVerificacion({ estado: 'valido', numero: VERIFICACION_INTEGRA.numero_expediente, datos: VERIFICACION_INTEGRA });
    expect(r).toMatchObject({ disponible: true, encontrado: true, numero: VERIFICACION_INTEGRA.numero_expediente, cadena_integra: VERIFICACION_INTEGRA.cadena.integra });
    expect(typeof r['estado']).toBe('string');
    expect(r['evidencias']).toBe(VERIFICACION_INTEGRA.evidencias.length);
    expect(resultadoVerificacion({ estado: 'no_encontrado', numero: 'QTP-2026-000001' })).toEqual({ disponible: true, encontrado: false, numero: 'QTP-2026-000001' });
    expect(resultadoVerificacion({ estado: 'formato_invalido', numero: 'x' })).toEqual({ disponible: false, motivo: 'numero_invalido' });
    expect(resultadoVerificacion({ estado: 'sin_conexion', numero: 'x' })).toEqual({ disponible: false, motivo: 'sin_conexion' });
    expect(resultadoVerificacion({ estado: 'error', numero: 'x', codigo: 'VER-SRV' })).toEqual({ disponible: false, motivo: 'verificacion_no_disponible' });
  });

  const cifra = (n: number | null) => (n === null ? { n: null, suprimido: true as const } : { n, suprimido: false as const });
  const periodo = { recibidos: cifra(120), en_proceso: cifra(10), decididos_por_persona: cifra(null), aprobados: cifra(80), rechazados: cifra(null), no_verificables: cifra(15) };
  const ESTADISTICAS: EstadisticasPublicasV1 = {
    version: 1,
    generado_en: '2026-09-28T10:00:00Z',
    k: 5,
    totales: periodo,
    ultimos_30_dias: periodo,
    mediana_horas_decision_90d: 20,
    integridad: { expedientes: cifra(100), integros: cifra(100) },
    por_codigo: [{ codigo: 'C.02', ...cifra(40) }, { codigo: 'otros', ...cifra(null) }],
    por_mes: [{ mes: '2026-09', recibidos: cifra(120), aprobados: cifra(80) }],
  };

  it('cifras públicas con supresión; sin instantánea, no disponibles', () => {
    expect(resultadoCifras(ESTADISTICAS)).toMatchObject({
      disponible: true,
      generado_el: '2026-09-28',
      minimo_publicable: 5,
      totales: { recibidos: 120, decididos_por_una_persona: 'suprimida', aprobados: 80 },
      expedientes_integros: 100,
      aprobados_por_codigo: [{ codigo: 'C.02', aprobados: 40 }, { codigo: 'otros', aprobados: 'suprimida' }],
      por_mes: [{ mes: '2026-09', recibidos: 120, aprobados: 80 }],
    });
    expect(JSON.stringify(resultadoCifras(ESTADISTICAS))).not.toMatch(/score|umbral|señal|confianza/i);
    expect(resultadoCifras(null)).toEqual({ disponible: false, motivo: 'sin_cifras' });
  });

  describe('HerramientasAsistente (ejecutor en el dispositivo)', () => {
    let catalogo: Record<string, unknown>;
    let verificar: ReturnType<typeof vi.fn>;
    let cargarCifras: ReturnType<typeof vi.fn>;
    const placas = new MapaPlacas();

    beforeEach(() => {
      placas.limpiar();
      ocultarDatosPersonales('mi placa ABC123', placas);
      catalogo = {
        estadoCatalogo: signal('listo'),
        estadoPicoPlaca: signal('listo'),
        infracciones: signal(INFRACCIONES),
        literales: signal(LITERALES),
        parametros: signal([P2026]),
        valores: signal(VALORES),
        ciudades: signal(PICO.ciudades),
        reglas: signal(REGLAS),
        diasNoHabiles: signal(FESTIVOS),
        cargarCatalogo: vi.fn(async () => undefined),
        cargarPicoPlaca: vi.fn(async () => undefined),
      };
      verificar = vi.fn(async (numero: string) => ({ estado: 'no_encontrado', numero }));
      cargarCifras = vi.fn(async () => ESTADISTICAS);
      TestBed.configureTestingModule({
        providers: [
          { provide: CatalogoService, useValue: catalogo },
          { provide: VerificacionService, useValue: { verificar } },
          { provide: EstadisticasPublicasService, useValue: { cargar: cargarCifras } },
        ],
      });
    });

    const ejecutar = (nombre: string, argumentos: Record<string, string | number | boolean>) =>
      TestBed.inject(HerramientasAsistente).ejecutar({ id: 'c1', nombre: nombre as never, argumentos }, { placas, ahora: AHORA });

    it('pico y placa con [PLACA_1]: la placa real nunca queda en el resultado', async () => {
      const r = await ejecutar('consultar_pico_y_placa', { ciudad: 'Medellín', placa: '[PLACA_1]' });
      expect(r).toMatchObject({ motivo: 'aplica', placa: '[PLACA_1]', digito: 3 });
      expect(catalogo['cargarPicoPlaca']).toHaveBeenCalled();
      expect(JSON.stringify(r)).not.toContain('ABC');
    });

    it('marcador desconocido, argumentos inválidos y catálogo sin cargar', async () => {
      expect(await ejecutar('consultar_pico_y_placa', { ciudad: 'Medellín', placa: '[PLACA_7]' })).toEqual({ disponible: false, motivo: 'placa_no_disponible' });
      expect(await ejecutar('consultar_pico_y_placa', { ciudad: 'M' })).toEqual({ disponible: false, motivo: 'argumentos_invalidos' });
      expect(await ejecutar('consultar_infracciones', { codigo: 'x' })).toEqual({ disponible: false, motivo: 'argumentos_invalidos' });
      expect(await ejecutar('verificar_expediente', {})).toEqual({ disponible: false, motivo: 'argumentos_invalidos' });
      expect(await ejecutar('consultar_cifras_publicas', { algo: 1 })).toEqual({ disponible: false, motivo: 'argumentos_invalidos' });
      (catalogo['estadoPicoPlaca'] as ReturnType<typeof signal<string>>).set('sin_conexion');
      expect(await ejecutar('consultar_pico_y_placa', { ciudad: 'Medellín' })).toEqual({ disponible: false, motivo: 'sin_conexion' });
      (catalogo['estadoCatalogo'] as ReturnType<typeof signal<string>>).set('error');
      expect(await ejecutar('consultar_infracciones', {})).toEqual({ disponible: false, motivo: 'catalogo_no_disponible' });
    });

    it('catálogo, verificación y cifras con sus servicios; resultados de 4 KiB o menos', async () => {
      const infracciones = await ejecutar('consultar_infracciones', { codigo: 'C.24' });
      expect(infracciones).toMatchObject({ encontrado: true, codigo: 'C.24' });
      expect(bytesJson(infracciones)).toBeLessThanOrEqual(4096);
      expect(await ejecutar('verificar_expediente', { numero: 'QTP-2026-000001' })).toEqual({ disponible: true, encontrado: false, numero: 'QTP-2026-000001' });
      expect(verificar).toHaveBeenCalledWith('QTP-2026-000001');
      expect(await ejecutar('consultar_cifras_publicas', {})).toMatchObject({ disponible: true, minimo_publicable: 5 });
    });

    it('una falla nunca se propaga: resultado no disponible', async () => {
      verificar.mockRejectedValueOnce(new Error('boom'));
      expect(await ejecutar('verificar_expediente', { numero: 'QTP-2026-000001' })).toEqual({ disponible: false, motivo: 'error_herramienta' });
      cargarCifras.mockRejectedValueOnce(new Error('TRA-CONTRATO'));
      expect(await ejecutar('consultar_cifras_publicas', {})).toEqual({ disponible: false, motivo: 'cifras_no_disponibles' });
    });

    it('oculta cualquier dato personal que quede en el resultado', async () => {
      (catalogo['infracciones'] as ReturnType<typeof signal<Infraccion[]>>).set([infraccion('C.02', 'Escribe a quejas@ejemplo.co', 15)]);
      const r = await ejecutar('consultar_infracciones', { codigo: 'C.02' });
      expect(r['descripcion']).toBe('Escribe a [correo]');
    });
  });
});
