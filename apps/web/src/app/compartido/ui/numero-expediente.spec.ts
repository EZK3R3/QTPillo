import { vi } from 'vitest';

import { aplicarFiltroExpediente, esNumeroExpediente, filtroBusquedaExpediente, normalizarBusqueda } from './numero-expediente';

describe('número de expediente — patrón y búsqueda (T09)', () => {
  it('reconoce solo QTP-AAAA-NNNNNN', () => {
    expect(esNumeroExpediente('QTP-2026-000123')).toBe(true);
    for (const v of ['qtp-2026-000123', 'QTP-26-000123', 'QTP-2026-123', 'QTP-2026-0001234', null, 12]) expect(esNumeroExpediente(v)).toBe(false);
  });

  it('sanea lo escrito: mayúsculas, solo [A-Z0-9-], máximo 20', () => {
    expect(normalizarBusqueda(" qtp-2026-000123'),*%")).toBe('QTP-2026-000123');
    expect(normalizarBusqueda('x'.repeat(40))).toHaveLength(20);
  });

  it('número completo → igualdad; dígitos → sufijo (y año si son 4); otro fragmento → contiene', () => {
    expect(filtroBusquedaExpediente('qtp-2026-000123')).toEqual({ tipo: 'exacto', valor: 'QTP-2026-000123' });
    expect(filtroBusquedaExpediente('123')).toEqual({ tipo: 'patrones', patrones: ['%123'] });
    expect(filtroBusquedaExpediente('2026')).toEqual({ tipo: 'patrones', patrones: ['%2026', 'QTP-2026-%'] });
    expect(filtroBusquedaExpediente('QTP-2026')).toEqual({ tipo: 'patrones', patrones: ['%QTP-2026%'] });
    expect(filtroBusquedaExpediente('  ')).toBeNull();
    expect(filtroBusquedaExpediente('--')).toBeNull();
  });

  it('«123» encuentra QTP-2026-000123 con el patrón de sufijo', () => {
    const filtro = filtroBusquedaExpediente('123');
    const patron = filtro?.tipo === 'patrones' ? filtro.patrones[0] : '';
    const regex = new RegExp(`^${(patron ?? '').replace(/%/g, '.*')}$`);
    expect(regex.test('QTP-2026-000123')).toBe(true);
    expect(regex.test('QTP-2026-000124')).toBe(false);
  });

  it('aplica eq, ilike u or sobre numero_expediente', () => {
    const consulta = { eq: vi.fn(() => consulta), ilike: vi.fn(() => consulta), or: vi.fn(() => consulta) };
    aplicarFiltroExpediente(consulta, filtroBusquedaExpediente('QTP-2026-000123'));
    expect(consulta.eq).toHaveBeenCalledWith('numero_expediente', 'QTP-2026-000123');
    aplicarFiltroExpediente(consulta, filtroBusquedaExpediente('123'));
    expect(consulta.ilike).toHaveBeenCalledWith('numero_expediente', '%123');
    aplicarFiltroExpediente(consulta, filtroBusquedaExpediente('2026'));
    expect(consulta.or).toHaveBeenCalledWith('numero_expediente.ilike.%2026,numero_expediente.ilike.QTP-2026-%');
    consulta.eq.mockClear();
    expect(aplicarFiltroExpediente(consulta, null)).toBe(consulta);
    expect(consulta.eq).not.toHaveBeenCalled();
  });
});
