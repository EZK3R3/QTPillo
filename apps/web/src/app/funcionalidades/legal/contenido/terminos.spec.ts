import { huellaSha256, indiceDocumento } from '../../../compartido/ui/documento-legal.logica';
import { esEnlaceSeguro } from '../../../compartido/ui/markdown-seguro.component';
import { DOCUMENTO, HUELLA_SHA256 } from './terminos';
import { VERSION_TERMINOS } from './version-terminos';

/** Huella de cada versión publicada: un texto nuevo exige una versión nueva, nunca reescribir una publicada. */
const PUBLICADAS: Readonly<Record<string, string>> = {
  '1.0': '01069996a153cb6c7a59b71c9f0645ea73ec1a3ca8a133a053caf4fc7981f1eb',
  '1.1': '7f6f2622b0a7bde0c1417dd5d609ebf70eaebd8742720ac12e3b73358b696da0',
};

const TODO = [...DOCUMENTO.esencial, DOCUMENTO.contenido].join('\n');

describe('Términos y condiciones de uso (contenido)', () => {
  it('versión, vigencia y huella: el texto es exactamente el publicado en su versión (R2.12)', async () => {
    expect(DOCUMENTO.id).toBe('terminos');
    expect(DOCUMENTO.titulo).toBe('Términos y condiciones de uso de QTPillo');
    expect(DOCUMENTO.version).toBe('1.1');
    expect(DOCUMENTO.vigenteDesde).toBe('2026-09-29');
    expect(HUELLA_SHA256).toBe(PUBLICADAS[DOCUMENTO.version]);
    expect(await huellaSha256(DOCUMENTO.contenido)).toBe(HUELLA_SHA256);
  });

  it('la versión es la que se registra al crear una cuenta (aceptacionActual)', () => {
    expect(DOCUMENTO.version).toBe(VERSION_TERMINOS);
  });

  it('«Lo esencial» en lectura fácil y el texto en el subconjunto de qx-markdown', () => {
    expect(DOCUMENTO.esencial).toHaveLength(8);
    expect(DOCUMENTO.contenido.startsWith('## ')).toBe(true);
    expect(DOCUMENTO.contenido).not.toMatch(/[<>\r]/);
    for (const [, destino] of DOCUMENTO.contenido.matchAll(/\]\(([^)]+)\)/g)) expect(esEnlaceSeguro(destino!), destino).toBe(true);
  });

  it('R2.10: condiciones, alcances y límites, derechos y deberes, responsabilidad, contacto y documentos relacionados', () => {
    const titulos = indiceDocumento(DOCUMENTO).map((entrada) => entrada.texto);
    expect(titulos).toEqual(
      expect.arrayContaining([
        'Qué es QTPillo y quién lo opera',
        'Aceptación de estos términos',
        'Quién puede usar QTPillo',
        'Tu cuenta',
        'Cómo reportar de forma segura y responsable',
        'Lo que QTPillo no es',
        'Uso indebido',
        'Responsabilidad',
        'Datos personales',
        'Propiedad intelectual',
        'Contacto',
      ]),
    );
    expect(TODO).toContain('Política de tratamiento de datos personales');
    expect(TODO).toContain('Política de derechos de autor y autorización de uso');
    expect(TODO).toContain('Ley 527 de 1999');
    expect(TODO).toContain('Tu reporte es información que la autoridad de tránsito valora');
  });

  describe('la cuenta con correo y contraseña (E13.1)', () => {
    it('es opcional: se reporta sin ella, y los reportes de la sesión anónima pasan a la cuenta', () => {
      expect(TODO).toContain('No necesitas crear una cuenta ni dar tu nombre para reportar');
      expect(TODO).toContain('puedes crear una cuenta con tu correo y una contraseña. Los reportes de tu sesión anónima pasan a tu cuenta.');
      expect(TODO).toContain('La cuenta es opcional.');
      expect(TODO).not.toMatch(/vincul/i);
    });

    it('se acepta con la casilla de autorización y se guarda la versión de cada documento', () => {
      expect(TODO).toContain('al marcar la casilla de autorización del formulario');
      expect(TODO).toContain('Guardamos con tu cuenta la versión de cada documento que aceptaste.');
    });

    it('custodia de la contraseña: personal, en secreto y sin compartir la cuenta', () => {
      expect(TODO).toContain('La cuenta es personal: no la compartas ni uses la de otra persona.');
      expect(TODO).toContain('Mantén tu contraseña en secreto y no la uses en otros servicios.');
      expect(TODO).toContain('eres responsable de custodiar tu contraseña y de cambiarla si crees que otra persona la conoce');
      expect(TODO).toContain('Nadie de QTPillo te pedirá por correo, por teléfono ni por mensajes tu contraseña o los códigos que te enviamos');
      expect(TODO).toContain('no-reply@qtpillo.com');
    });

    it('acceso ajeno: recuperar la contraseña, cierre de las demás sesiones y contacto', () => {
      expect(TODO).toContain('si crees que otra persona entró a tu cuenta, crea una contraseña nueva con «¿Olvidaste tu contraseña?»');
      expect(TODO).toContain('Al cambiarla, cerramos la sesión en los demás dispositivos.');
      expect(TODO).toContain('Si no puedes recuperar tu cuenta, escríbenos por los canales de «Atención a la ciudadanía».');
      expect(TODO).toContain('Te avisamos por correo cuando cambian la contraseña o el correo de tu cuenta.');
    });

    it('Resend envía los correos de las cuentas, en Estados Unidos', () => {
      expect(TODO).toContain('Resend envía los correos de las cuentas');
      expect(TODO).not.toContain('solo entrega a direcciones autorizadas');
    });
  });

  it('veracidad: una persona revisa toda aprobación, la IA no sanciona y la autoridad decide', () => {
    expect(TODO).toContain('Ninguna infracción se aprueba sin que una persona la revise');
    expect(TODO).not.toMatch(/siempre decide una persona|cada decisión la toma una persona/i);
    expect(TODO).toContain('La inteligencia artificial no sanciona.');
  });

  it('uso responsable sin tono acusatorio: fraude procesal (art. 453) y nunca el 435 como regla; sin admiraciones', () => {
    expect(TODO).toContain('artículo 453');
    expect(TODO).toContain('Ley 2502 de 2025');
    expect(TODO).not.toMatch(/\b435\b/);
    expect(TODO).not.toMatch(/[!¡]/);
  });

  it('contacto del Centro de Atención QTPillo, sin datos de demostración ni teléfonos propios', () => {
    expect(TODO).toContain('**El Organismo de tránsito del piloto** es el responsable del tratamiento de tus datos');
    expect(TODO).toContain('- Centro de Atención QTPillo, en Medellín, Antioquia, Colombia.');
    expect(TODO).toContain('- Correo: atencion@qtpillo.com');
    expect(TODO).toContain('- Horario: Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos.');
    expect(TODO).not.toMatch(/demostraci|qtpillo\.example|01 8000|000 000/i);
  });
});
