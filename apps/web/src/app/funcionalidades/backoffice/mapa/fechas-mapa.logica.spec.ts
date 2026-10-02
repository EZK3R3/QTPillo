import { DIAS_RANGO_POR_DEFECTO, MAXIMO_DIAS_RANGO, diasEntre, esFechaIso, hoyEnBogota, rangoPorDefecto, sumarDias } from './fechas-mapa.logica';

describe('fechas del mapa', () => {
  it('esFechaIso acepta solo AAAA-MM-DD existentes', () => {
    expect(esFechaIso('2026-09-15')).toBe(true);
    expect(esFechaIso('2026-02-30')).toBe(false);
    expect(esFechaIso('15/09/2026')).toBe(false);
    expect(esFechaIso('2026-9-5')).toBe(false);
    expect(esFechaIso(20260915)).toBe(false);
    expect(esFechaIso(null)).toBe(false);
  });

  it('diasEntre y sumarDias trabajan en días calendario UTC', () => {
    expect(diasEntre('2026-08-17', '2026-09-15')).toBe(29);
    expect(diasEntre('2026-09-15', '2026-09-15')).toBe(0);
    expect(diasEntre('2026-09-15', '2026-09-14')).toBe(-1);
    expect(sumarDias('2026-09-15', -29)).toBe('2026-08-17');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('hoyEnBogota corta el día en America/Bogota (UTC−5)', () => {
    expect(hoyEnBogota(new Date('2026-09-16T03:30:00Z'))).toBe('2026-09-15');
    expect(hoyEnBogota(new Date('2026-09-16T05:00:00Z'))).toBe('2026-09-16');
  });

  it('rangoPorDefecto son los últimos 30 días incluidos ambos extremos; el máximo de la base es 366 días de diferencia', () => {
    const rango = rangoPorDefecto(new Date('2026-09-15T18:00:00Z'));
    expect(rango).toEqual({ desde: '2026-08-17', hasta: '2026-09-15' });
    expect(diasEntre(rango.desde, rango.hasta) + 1).toBe(DIAS_RANGO_POR_DEFECTO);
    expect(rangoPorDefecto().hasta).toBe(hoyEnBogota());
    expect(MAXIMO_DIAS_RANGO).toBe(366);
  });
});
