import { CONTACTO_INSTITUCIONAL, FECHA_VERIFICACION_REDES, LINEA_EMERGENCIAS, TELEFONO_SIGNOS_EN_RED } from './contacto-institucional';
import {
  VERSION_WEB,
  canalesDeAtencion,
  enlaceCanal,
  lineaVersion,
  nombreAccesibleRed,
  soloDigitos,
  textoDomicilio,
} from './contacto-institucional.logica';
import { problemasDeVocabulario } from './vocabulario.fixtures';

describe('enlaceCanal (R1.6)', () => {
  it('la Línea 123 y Signos en Red, que son reales, se pueden marcar (con o sin el indicativo 57)', () => {
    expect(enlaceCanal({ tipo: 'telefono', numero: LINEA_EMERGENCIAS })).toBe('tel:123');
    expect(enlaceCanal({ tipo: 'telefono', numero: TELEFONO_SIGNOS_EN_RED })).toBe('tel:+576016651304');
    expect(enlaceCanal({ tipo: 'telefono', numero: '+57 601 665 1304' })).toBe('tel:+576016651304');
  });

  it('ningún otro número es marcable: QTPillo no tiene líneas propias', () => {
    expect(enlaceCanal({ tipo: 'telefono', numero: '+57 604 123 4567' })).toBeNull();
    expect(enlaceCanal({ tipo: 'telefono', numero: '01 8000 123 456' })).toBeNull();
    expect(enlaceCanal({ tipo: 'telefono', numero: 'sin número' })).toBeNull();
  });

  it('los correos válidos van como mailto: (sin espacios alrededor) y los inválidos no son enlace', () => {
    expect(enlaceCanal({ tipo: 'correo', direccion: 'atencion@qtpillo.com' })).toBe('mailto:atencion@qtpillo.com');
    expect(enlaceCanal({ tipo: 'correo', direccion: ' datos.personales@qtpillo.com ' })).toBe('mailto:datos.personales@qtpillo.com');
    expect(enlaceCanal({ tipo: 'correo', direccion: 'sin arroba.com' })).toBeNull();
    expect(enlaceCanal({ tipo: 'correo', direccion: 'atencion@qtpillo' })).toBeNull();
    expect(enlaceCanal({ tipo: 'correo', direccion: 'a@b.com?subject=x' })).toBeNull();
    expect(soloDigitos('+57 (604) 000-0000')).toBe('576040000000');
  });
});

describe('datos de contacto institucional', () => {
  it('entidad, responsable, domicilio sin calle ni código postal, horario y los cuatro correos @qtpillo.com', () => {
    expect(CONTACTO_INSTITUCIONAL.entidad).toBe('Centro de Atención QTPillo');
    expect(CONTACTO_INSTITUCIONAL.responsable).toBe('Organismo de tránsito del piloto');
    expect(CONTACTO_INSTITUCIONAL.domicilio).toEqual({ municipio: 'Medellín', departamento: 'Antioquia', pais: 'Colombia' });
    expect(CONTACTO_INSTITUCIONAL.horario).toBe('Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos');
    expect(CONTACTO_INSTITUCIONAL.correos).toEqual({
      atencion: 'atencion@qtpillo.com',
      datosPersonales: 'datos.personales@qtpillo.com',
      notificacionesJudiciales: 'notificaciones.judiciales@qtpillo.com',
      accesibilidad: 'accesibilidad@qtpillo.com',
    });
  });

  it('sin teléfonos propios, sin dirección de calle y sin rastro de datos ficticios', () => {
    expect(CONTACTO_INSTITUCIONAL).not.toHaveProperty('telefonos');
    expect(CONTACTO_INSTITUCIONAL).not.toHaveProperty('demostracion');
    const todo = JSON.stringify(CONTACTO_INSTITUCIONAL);
    expect(todo).not.toMatch(/demostraci|\.example|0{6}|00-00|@QTPilloCO|01 8000/i);
  });

  it('las redes son las oficiales de Quipux, verificadas, solo https:// y en su propio dominio', () => {
    expect(FECHA_VERIFICACION_REDES).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(CONTACTO_INSTITUCIONAL.redes).toEqual([
      { red: 'linkedin', nombre: 'LinkedIn', url: 'https://www.linkedin.com/company/quipux/' },
      { red: 'instagram', nombre: 'Instagram', url: 'https://www.instagram.com/quipux/' },
      { red: 'facebook', nombre: 'Facebook', url: 'https://www.facebook.com/Quipux.co/' },
      { red: 'x', nombre: 'X', url: 'https://x.com/quipux_co' },
    ]);
    const dominios: Record<string, RegExp> = {
      linkedin: /^(www\.)?linkedin\.com$/,
      instagram: /^(www\.)?instagram\.com$/,
      facebook: /^(www\.)?facebook\.com$/,
      x: /^x\.com$/,
    };
    for (const { red, url } of CONTACTO_INSTITUCIONAL.redes) {
      const destino = new URL(url);
      expect(destino.protocol, red).toBe('https:');
      expect(destino.hostname, red).toMatch(dominios[red]!);
      expect(destino.pathname.toLowerCase(), red).toContain('quipux');
    }
  });

  it('el operador tecnológico es real y se enlaza por https a su sitio', () => {
    expect(CONTACTO_INSTITUCIONAL.operador.nombre).toBe('Quipux S.A.S.');
    expect(CONTACTO_INSTITUCIONAL.operador.direccion).toBe('Carrera 43A n.º 3 Sur-130, Medellín');
    expect(CONTACTO_INSTITUCIONAL.operador.sitio).toBe('https://www.quipux.com/');
  });

  it('ningún dato de contacto usa vocabulario del motor, jerga técnica ni porcentajes', () => {
    expect(problemasDeVocabulario(JSON.stringify(CONTACTO_INSTITUCIONAL))).toEqual([]);
  });
});

describe('canalesDeAtencion', () => {
  it('los cuatro correos en orden, cada uno con su mailto:', () => {
    const filas = canalesDeAtencion(CONTACTO_INSTITUCIONAL);
    expect(filas).toEqual([
      { id: 'correo-atencion', etiqueta: 'Atención a la ciudadanía', valor: 'atencion@qtpillo.com', enlace: 'mailto:atencion@qtpillo.com' },
      {
        id: 'correo-datos',
        etiqueta: 'Protección de datos personales',
        valor: 'datos.personales@qtpillo.com',
        enlace: 'mailto:datos.personales@qtpillo.com',
      },
      {
        id: 'correo-notificaciones',
        etiqueta: 'Notificaciones judiciales',
        valor: 'notificaciones.judiciales@qtpillo.com',
        enlace: 'mailto:notificaciones.judiciales@qtpillo.com',
      },
      { id: 'correo-accesibilidad', etiqueta: 'Accesibilidad', valor: 'accesibilidad@qtpillo.com', enlace: 'mailto:accesibilidad@qtpillo.com' },
    ]);
  });
});

describe('textos del pie', () => {
  it('textoDomicilio une municipio, departamento y país', () => {
    expect(textoDomicilio(CONTACTO_INSTITUCIONAL.domicilio)).toBe('Medellín, Antioquia, Colombia');
  });

  it('nombreAccesibleRed dice de quién es la cuenta y que abre otra pestaña', () => {
    expect(nombreAccesibleRed({ nombre: 'LinkedIn' })).toBe('Quipux en LinkedIn (abre en otra pestaña)');
    expect(CONTACTO_INSTITUCIONAL.redes.map(nombreAccesibleRed)).toEqual([
      'Quipux en LinkedIn (abre en otra pestaña)',
      'Quipux en Instagram (abre en otra pestaña)',
      'Quipux en Facebook (abre en otra pestaña)',
      'Quipux en X (abre en otra pestaña)',
    ]);
  });

  it('lineaVersion usa la versión de la app y el año en Colombia', () => {
    expect(VERSION_WEB).toMatch(/^\d+\.\d+\.\d+/);
    expect(lineaVersion('1.2.3', new Date('2026-09-27T12:00:00-05:00'))).toBe('Versión 1.2.3 · 2026');
    // 1 de enero a las 03:00 en UTC sigue siendo 31 de diciembre en Bogotá.
    expect(lineaVersion('1.2.3', new Date('2027-01-01T03:00:00Z'))).toBe('Versión 1.2.3 · 2026');
  });
});
