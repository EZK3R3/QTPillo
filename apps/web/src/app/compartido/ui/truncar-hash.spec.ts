import { truncarHash } from './truncar-hash';

describe('truncarHash (§4.3)', () => {
  const sha256 = 'a3f9c1e2b4d6f8a0c2e4d6f8a0b2c4d6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8';

  it('muestra 8 primeros … 6 últimos para un SHA-256', () => {
    expect(truncarHash(sha256)).toBe('a3f9c1e2…f4a6b8');
    expect(truncarHash(sha256)).toHaveLength(15);
  });

  it('no trunca valores cortos ni los rompe', () => {
    expect(truncarHash('QTP-2026-000342')).toBe('QTP-2026-000342');
    expect(truncarHash('abc')).toBe('abc');
    expect(truncarHash('')).toBe('');
  });

  it('admite otros anchos y recorta espacios', () => {
    expect(truncarHash(`  ${sha256}  `, 4, 4)).toBe('a3f9…a6b8');
  });
});
