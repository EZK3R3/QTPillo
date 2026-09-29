import { correoValido, destinoSeguro } from './acceso.logica';

describe('destinoSeguro (sin redirección abierta)', () => {
  it('acepta rutas internas con parámetros', () => {
    expect(destinoSeguro('/backoffice/abc?x=1')).toBe('/backoffice/abc?x=1');
    expect(destinoSeguro('/backoffice/admin')).toBe('/backoffice/admin');
  });

  it('rechaza dominios externos, esquemas, barras invertidas, control y bucles a /entrar', () => {
    for (const malo of ['https://malo.example', '//malo.example', '/\\malo.example', 'javascript:alert(1)', '/javascript:x', 'backoffice', '/ok\nmal', '/entrar', '/entrar?volver=/x', '', null, undefined]) {
      expect(destinoSeguro(malo)).toBe('/backoffice');
    }
  });
});

describe('correoValido', () => {
  it('valida la forma mínima', () => {
    expect(correoValido(' validador@qtpillo.dev ')).toBe(true);
    expect(correoValido('sin-arroba')).toBe(false);
    expect(correoValido('a@b')).toBe(false);
  });
});
