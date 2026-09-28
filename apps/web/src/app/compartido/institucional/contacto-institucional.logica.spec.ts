import { CONTACTO_INSTITUCIONAL, LINEA_EMERGENCIAS, TELEFONO_SIGNOS_EN_RED } from './contacto-institucional';
import {
  MARCA_REDES_DEMOSTRACION,
  VERSION_WEB,
  canalesDeAtencion,
  direccionCompleta,
  enlaceCanal,
  esCorreoDemostracion,
  esTelefonoDemostracion,
  lineaVersion,
  soloDigitos,
  textoRedes,
} from './contacto-institucional.logica';
import { problemasDeVocabulario } from './vocabulario.fixtures';

describe('enlaceCanal (R1.6)', () => {
  it('con datos de demostración ningún canal ficticio es enlace: ni tel:, ni mailto:, ni redes', () => {
    const { telefonos, correos } = CONTACTO_INSTITUCIONAL;
    for (const numero of Object.values(telefonos)) expect(enlaceCanal({ tipo: 'telefono', numero }, true), numero).toBeNull();
    for (const direccion of Object.values(correos)) expect(enlaceCanal({ tipo: 'correo', direccion }, true), direccion).toBeNull();
    for (const { red, usuario } of CONTACTO_INSTITUCIONAL.redes) {
      expect(enlaceCanal({ tipo: 'red', red, usuario }, true), red).toBeNull();
    }
  });

  it('la Línea 123 y Signos en Red, que son reales, siempre se pueden marcar', () => {
    for (const demostracion of [true, false]) {
      expect(enlaceCanal({ tipo: 'telefono', numero: LINEA_EMERGENCIAS }, demostracion)).toBe('tel:123');
      expect(enlaceCanal({ tipo: 'telefono', numero: TELEFONO_SIGNOS_EN_RED }, demostracion)).toBe('tel:+576016651304');
      expect(enlaceCanal({ tipo: 'telefono', numero: '+57 601 665 1304' }, demostracion)).toBe('tel:+576016651304');
    }
  });

  it('sin demostración: tel: con + si el número lo trae, mailto: para correos y nunca las redes', () => {
    expect(enlaceCanal({ tipo: 'telefono', numero: '+57 604 123 4567' }, false)).toBe('tel:+576041234567');
    expect(enlaceCanal({ tipo: 'telefono', numero: '01 8000 123 456' }, false)).toBe('tel:018000123456');
    expect(enlaceCanal({ tipo: 'telefono', numero: 'sin número' }, false)).toBeNull();
    expect(enlaceCanal({ tipo: 'correo', direccion: 'atencion@entidad.gov.co' }, false)).toBe('mailto:atencion@entidad.gov.co');
    expect(enlaceCanal({ tipo: 'red', red: 'X', usuario: '@entidad' }, false)).toBeNull();
  });
});

describe('datos de contacto de demostración', () => {
  it('son de demostración: correos .example idénticos a los del aviso vigente y teléfonos con ceros evidentes', () => {
    expect(CONTACTO_INSTITUCIONAL.demostracion).toBe(true);
    expect(CONTACTO_INSTITUCIONAL.correos).toEqual({
      atencion: 'atencion@qtpillo.example',
      datosPersonales: 'datos.personales@qtpillo.example',
      notificacionesJudiciales: 'notificaciones.judiciales@qtpillo.example',
      accesibilidad: 'accesibilidad@qtpillo.example',
    });
    for (const correo of Object.values(CONTACTO_INSTITUCIONAL.correos)) expect(esCorreoDemostracion(correo), correo).toBe(true);
    for (const numero of Object.values(CONTACTO_INSTITUCIONAL.telefonos)) expect(esTelefonoDemostracion(numero), numero).toBe(true);
    expect(CONTACTO_INSTITUCIONAL.telefonos.conmutador.startsWith('+57 ')).toBe(true);
    expect(CONTACTO_INSTITUCIONAL.responsable).toBe('Organismo de tránsito del piloto (demostración)');
    expect(CONTACTO_INSTITUCIONAL.sede).toEqual({
      direccion: 'Carrera 00 n.º 00-00',
      municipio: 'Medellín',
      departamento: 'Antioquia',
      pais: 'Colombia',
      codigoPostal: '000000',
    });
  });

  it('el operador tecnológico es real y se enlaza por https a su sitio, sin sus canales de atención', () => {
    expect(CONTACTO_INSTITUCIONAL.operador.nombre).toBe('Quipux S.A.S.');
    expect(CONTACTO_INSTITUCIONAL.operador.sitio).toBe('https://www.quipux.com/');
    expect(JSON.stringify(CONTACTO_INSTITUCIONAL.operador)).not.toMatch(/@|tel:|mailto:/);
  });

  it('esCorreoDemostracion y esTelefonoDemostracion distinguen un dato real de uno de demostración', () => {
    expect(esCorreoDemostracion('atencion@qtpillo.com')).toBe(false);
    expect(esCorreoDemostracion('atencion@example.com')).toBe(false);
    expect(esCorreoDemostracion('sin arroba.example')).toBe(false);
    expect(esTelefonoDemostracion('+57 604 444 4444')).toBe(false);
    expect(esTelefonoDemostracion(LINEA_EMERGENCIAS)).toBe(false);
    expect(soloDigitos('+57 (604) 000-0000')).toBe('576040000000');
  });

  it('ningún dato de contacto usa vocabulario del motor, jerga técnica ni porcentajes', () => {
    expect(problemasDeVocabulario(JSON.stringify(CONTACTO_INSTITUCIONAL))).toEqual([]);
  });
});

describe('canalesDeAtencion', () => {
  it('seis canales en orden, todos como texto mientras sean de demostración', () => {
    const filas = canalesDeAtencion(CONTACTO_INSTITUCIONAL);
    expect(filas.map((f) => [f.id, f.etiqueta, f.valor])).toEqual([
      ['linea-gratuita', 'Línea gratuita nacional', '01 8000 000 000'],
      ['conmutador', 'Conmutador', '+57 604 000 0000'],
      ['correo-atencion', 'Atención a la ciudadanía', 'atencion@qtpillo.example'],
      ['correo-datos', 'Protección de datos personales', 'datos.personales@qtpillo.example'],
      ['correo-notificaciones', 'Notificaciones judiciales', 'notificaciones.judiciales@qtpillo.example'],
      ['correo-accesibilidad', 'Accesibilidad', 'accesibilidad@qtpillo.example'],
    ]);
    expect(filas.every((f) => f.enlace === null)).toBe(true);
  });

  it('con datos reales los teléfonos y correos pasan a ser enlaces', () => {
    const real = canalesDeAtencion({ ...CONTACTO_INSTITUCIONAL, demostracion: false });
    expect(real.map((f) => f.enlace)).toEqual([
      'tel:018000000000',
      'tel:+576040000000',
      'mailto:atencion@qtpillo.example',
      'mailto:datos.personales@qtpillo.example',
      'mailto:notificaciones.judiciales@qtpillo.example',
      'mailto:accesibilidad@qtpillo.example',
    ]);
  });
});

describe('textos del pie', () => {
  it('direccionCompleta une dirección, municipio, departamento y país', () => {
    expect(direccionCompleta(CONTACTO_INSTITUCIONAL.sede)).toBe('Carrera 00 n.º 00-00, Medellín, Antioquia, Colombia');
  });

  it('textoRedes agrupa por usuario con la conjunción en español y, con datos de demostración, lleva la marca junto al dato', () => {
    expect(CONTACTO_INSTITUCIONAL.demostracion).toBe(true);
    expect(textoRedes(CONTACTO_INSTITUCIONAL.redes, CONTACTO_INSTITUCIONAL.demostracion)).toBe(
      '@QTPilloCO en X, Instagram, Facebook, YouTube y LinkedIn (cuentas de demostración)',
    );
    expect(textoRedes(CONTACTO_INSTITUCIONAL.redes, false)).toBe('@QTPilloCO en X, Instagram, Facebook, YouTube y LinkedIn');
    const varias = [{ red: 'X', usuario: '@a' }, { red: 'Instagram', usuario: '@b' }, { red: 'Facebook', usuario: '@a' }];
    expect(textoRedes(varias, false)).toBe('@a en X y Facebook; @b en Instagram');
    expect(textoRedes(varias, true)).toBe(`@a en X y Facebook; @b en Instagram ${MARCA_REDES_DEMOSTRACION}`);
    // Sin redes no hay nada que marcar.
    expect(textoRedes([], true)).toBe('');
  });

  it('lineaVersion usa la versión de la app y el año en Colombia', () => {
    expect(VERSION_WEB).toMatch(/^\d+\.\d+\.\d+/);
    expect(lineaVersion('1.2.3', new Date('2026-09-27T12:00:00-05:00'))).toBe('Versión 1.2.3 · 2026');
    // 1 de enero a las 03:00 en UTC sigue siendo 31 de diciembre en Bogotá.
    expect(lineaVersion('1.2.3', new Date('2027-01-01T03:00:00Z'))).toBe('Versión 1.2.3 · 2026');
  });
});
