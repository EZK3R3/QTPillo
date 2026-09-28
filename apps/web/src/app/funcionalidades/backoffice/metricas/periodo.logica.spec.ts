import {
  DIAS_POR_DEFECTO,
  MAXIMO_DIAS_RANGO,
  MENSAJE_RANGO,
  diaBogota,
  diasDelRango,
  esDiaValido,
  formatearDia,
  formatearDuracion,
  problemaRango,
  rangoPorDefecto,
  sumarDias,
} from './periodo.logica';

describe('periodo de consulta (días de Bogotá, 1 a 366 días)', () => {
  it('diaBogota usa el día civil de Bogotá, no el de UTC', () => {
    // 02:30 UTC del 28 es aún el 27 en Bogotá (UTC−5).
    expect(diaBogota(new Date('2026-09-28T02:30:00Z'))).toBe('2026-09-27');
    expect(diaBogota(new Date('2026-09-28T05:00:00Z'))).toBe('2026-09-28');
  });

  it('esDiaValido exige AAAA-MM-DD de un día real', () => {
    expect(esDiaValido('2026-02-28')).toBe(true);
    expect(esDiaValido('2028-02-29')).toBe(true);
    expect(esDiaValido('2026-02-29')).toBe(false);
    expect(esDiaValido('2026-9-1')).toBe(false);
    expect(esDiaValido('')).toBe(false);
    expect(esDiaValido(20260901)).toBe(false);
  });

  it('sumarDias cruza meses y años; un día inválido se devuelve igual', () => {
    expect(sumarDias('2026-09-27', -29)).toBe('2026-08-29');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('no-es-dia', 3)).toBe('no-es-dia');
  });

  it('rangoPorDefecto: los últimos 30 días hasta hoy en Bogotá', () => {
    const rango = rangoPorDefecto(new Date('2026-09-28T02:30:00Z'));
    expect(rango).toEqual({ desde: '2026-08-29', hasta: '2026-09-27' });
    expect(diasDelRango(rango)).toBe(DIAS_POR_DEFECTO);
    expect(rangoPorDefecto(new Date('2026-09-27T15:00:00Z'), 1)).toEqual({ desde: '2026-09-27', hasta: '2026-09-27' });
    expect(rangoPorDefecto(new Date('2026-09-27T15:00:00Z'), 0)).toEqual({ desde: '2026-09-27', hasta: '2026-09-27' });
  });

  it('problemaRango: formato, orden y largo, como los rechaza la base (rango_fechas_invalido)', () => {
    expect(problemaRango({ desde: '2026-09-01', hasta: '2026-09-30' })).toBeNull();
    expect(problemaRango({ desde: '2026-09-30', hasta: '2026-09-30' })).toBeNull();
    expect(problemaRango({ desde: '', hasta: '2026-09-30' })).toBe('formato');
    expect(problemaRango({ desde: '2026-10-01', hasta: '2026-09-30' })).toBe('orden');
    expect(problemaRango({ desde: '2025-09-29', hasta: '2026-09-30' })).toBe('largo');
    expect(problemaRango({ desde: '2025-09-30', hasta: '2026-09-30' })).toBeNull();
    expect(diasDelRango({ desde: '2025-10-01', hasta: '2026-10-01' })).toBe(MAXIMO_DIAS_RANGO);
    expect(problemaRango({ desde: '2025-10-01', hasta: '2026-10-01' })).toBeNull();
    expect(diasDelRango({ desde: 'x', hasta: '2026-10-01' })).toBeNull();
    for (const mensaje of Object.values(MENSAJE_RANGO)) expect(mensaje.length).toBeGreaterThan(20);
  });

  it('formatearDia muestra el día civil sin correrlo por la zona horaria', () => {
    expect(formatearDia('2026-09-21')).toMatch(/^21 (de )?sept?\.?$/);
    expect(formatearDia('2026-09-01')).toMatch(/^0?1 (de )?sept?\.?$/);
    expect(formatearDia('otra cosa')).toBe('otra cosa');
  });

  it('formatearDuracion elige la unidad legible; sin pares medidos, «—»', () => {
    expect(formatearDuracion(4.2)).toBe('4,2 s');
    expect(formatearDuracion(750)).toBe('12,5 min');
    expect(formatearDuracion(15_840)).toBe('4,4 h');
    expect(formatearDuracion(86_400 * 2.1)).toBe('2,1 días');
    expect(formatearDuracion(null)).toBe('—');
    expect(formatearDuracion(undefined)).toBe('—');
    expect(formatearDuracion(-1)).toBe('—');
    expect(formatearDuracion(Number.NaN)).toBe('—');
  });
});
