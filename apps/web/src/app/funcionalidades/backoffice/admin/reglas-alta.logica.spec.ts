import { describe, expect, it } from 'vitest';

import {
  aFilaRegla,
  DIAS_SEMANA,
  hayDuplicada,
  parsearDigitos,
  parsearExenciones,
  POSICIONES_DIGITO,
  TIPOS_VEHICULO,
  validarRegla,
  type BorradorRegla,
  type ReglaExistente,
} from './reglas-alta.logica';

/** Borrador válido de referencia: Medellín/carro/lunes, 6 y 9 al final, 05:00–20:00, vigencia abierta. */
const BORRADOR: BorradorRegla = {
  ciudadId: '05001',
  tipoVehiculo: 'carro',
  diaSemana: 1,
  digitosTexto: '6, 9',
  posicionDigito: 'ultimo',
  horaInicio: '05:00',
  horaFin: '20:00',
  vigenteDesde: '2026-08-03',
  vigenteHasta: '',
  fuenteNormativa: 'Decreto X',
  aplicaDiasNoHabiles: false,
  exencionesTexto: '',
};

const con = (cambios: Partial<BorradorRegla>): BorradorRegla => ({ ...BORRADOR, ...cambios });

describe('reglas-alta.logica', () => {
  it('declara los enums cerrados que acepta la base', () => {
    expect(TIPOS_VEHICULO).toEqual(['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro']);
    expect(POSICIONES_DIGITO).toEqual(['ultimo', 'primero']);
    expect(DIAS_SEMANA).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  describe('parsearDigitos', () => {
    it('una cadena vacía no es un error: son cero dígitos', () => {
      expect(parsearDigitos('')).toEqual({ digitos: [], errores: [] });
      expect(parsearDigitos('   ')).toEqual({ digitos: [], errores: [] });
    });

    it('separa por comas o espacios, colapsa repetidos y ordena ascendente', () => {
      expect(parsearDigitos('6, 9')).toEqual({ digitos: [6, 9], errores: [] });
      expect(parsearDigitos('9 6 6')).toEqual({ digitos: [6, 9], errores: [] });
      expect(parsearDigitos('0, 9, 0')).toEqual({ digitos: [0, 9], errores: [] });
    });

    it('rechaza lo que no es un dígito y lo que sale del rango 0–9', () => {
      expect(parsearDigitos('a').errores).toHaveLength(1);
      expect(parsearDigitos('10').errores).toHaveLength(1);
      expect(parsearDigitos('1, 10, x').errores).toHaveLength(2);
      expect(parsearDigitos('1, 10, x').digitos).toEqual([1]);
    });
  });

  describe('parsearExenciones', () => {
    it('recorta espacios, descarta vacíos y una cadena vacía queda sin excepciones', () => {
      expect(parsearExenciones('')).toEqual([]);
      expect(parsearExenciones('  ')).toEqual([]);
      expect(parsearExenciones(' a , b ,, c ')).toEqual(['a', 'b', 'c']);
    });
  });

  describe('validarRegla', () => {
    it('un borrador completo no tiene errores', () => {
      expect(validarRegla(BORRADOR)).toEqual([]);
    });

    it('un borrador sin dígitos es válido (nace sin verificar)', () => {
      expect(validarRegla(con({ digitosTexto: '' }))).toEqual([]);
    });

    it('rechaza cada restricción del CA con al menos un mensaje', () => {
      expect(validarRegla(con({ ciudadId: '' }))).not.toEqual([]);
      expect(validarRegla(con({ tipoVehiculo: 'lancha' }))).not.toEqual([]);
      expect(validarRegla(con({ diaSemana: 0 }))).not.toEqual([]);
      expect(validarRegla(con({ diaSemana: 8 }))).not.toEqual([]);
      expect(validarRegla(con({ posicionDigito: 'medio' }))).not.toEqual([]);
      expect(validarRegla(con({ digitosTexto: '10' }))).not.toEqual([]);
      expect(validarRegla(con({ digitosTexto: 'a' }))).not.toEqual([]);
      expect(validarRegla(con({ horaInicio: '20:00', horaFin: '05:00' }))).not.toEqual([]);
      expect(validarRegla(con({ vigenteDesde: '' }))).not.toEqual([]);
      expect(validarRegla(con({ vigenteDesde: '2026-08-03', vigenteHasta: '2026-01-01' }))).not.toEqual([]);
      expect(validarRegla(con({ fuenteNormativa: '   ' }))).not.toEqual([]);
    });

    it('una fecha hasta posterior a la desde es válida', () => {
      expect(validarRegla(con({ vigenteHasta: '2026-12-31' }))).toEqual([]);
    });

    it('una hora de fin igual a la de inicio se rechaza (debe ser posterior)', () => {
      expect(validarRegla(con({ horaInicio: '05:00', horaFin: '05:00' }))).not.toEqual([]);
    });
  });

  describe('hayDuplicada', () => {
    const EXISTENTES: ReglaExistente[] = [
      { ciudadId: '05001', tipoVehiculo: 'carro', diaSemana: 1, vigenteDesde: '2026-01-01' },
    ];

    it('detecta misma ciudad, vehículo, día y fecha desde', () => {
      expect(hayDuplicada(EXISTENTES, con({ vigenteDesde: '2026-01-01' }))).toBe(true);
    });

    it('no confunde fechas desde distintas ni otro día o vehículo', () => {
      expect(hayDuplicada(EXISTENTES, con({ vigenteDesde: '2027-01-01' }))).toBe(false);
      expect(hayDuplicada(EXISTENTES, con({ diaSemana: 2, vigenteDesde: '2026-01-01' }))).toBe(false);
      expect(hayDuplicada(EXISTENTES, con({ tipoVehiculo: 'moto', vigenteDesde: '2026-01-01' }))).toBe(false);
    });
  });

  describe('aFilaRegla', () => {
    it('emite la fila snake_case exacta, con verificado=false, aplica=true y vigencia abierta', () => {
      const fila = aFilaRegla(BORRADOR);
      expect(Object.keys(fila).sort()).toEqual(
        [
          'aplica',
          'aplica_dias_no_habiles',
          'ciudad_id',
          'dia_semana',
          'digitos',
          'exenciones',
          'fuente_normativa',
          'hora_fin',
          'hora_inicio',
          'posicion_digito',
          'tipo_vehiculo',
          'verificado',
          'vigente_desde',
          'vigente_hasta',
        ].sort(),
      );
      expect(fila).toEqual({
        ciudad_id: '05001',
        tipo_vehiculo: 'carro',
        dia_semana: 1,
        posicion_digito: 'ultimo',
        digitos: [6, 9],
        hora_inicio: '05:00',
        hora_fin: '20:00',
        vigente_desde: '2026-08-03',
        vigente_hasta: null,
        fuente_normativa: 'Decreto X',
        aplica_dias_no_habiles: false,
        exenciones: [],
        verificado: false,
        aplica: true,
      });
    });

    it('sin dígitos emite [] y sin excepciones emite []; la fecha hasta informada viaja tal cual', () => {
      const fila = aFilaRegla(con({ digitosTexto: '', exencionesTexto: '', vigenteHasta: '2026-12-31' }));
      expect(fila.digitos).toEqual([]);
      expect(fila.exenciones).toEqual([]);
      expect(fila.vigente_hasta).toBe('2026-12-31');
      expect(fila.verificado).toBe(false);
      expect(fila.aplica).toBe(true);
    });

    it('traduce excepciones separadas por comas', () => {
      const fila = aFilaRegla(con({ exencionesTexto: ' transporte público , emergencias ' }));
      expect(fila.exenciones).toEqual(['transporte público', 'emergencias']);
    });
  });
});
