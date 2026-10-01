import { VERSION_POLITICA_PRIVACIDAD } from '../../../compartido/privacidad/privacidad.logica';
import { huellaSha256, indiceDocumento } from '../../../compartido/ui/documento-legal.logica';
import { esEnlaceSeguro } from '../../../compartido/ui/markdown-seguro.component';
import { DOCUMENTO, HUELLA_SHA256 } from './politica-privacidad';

/** Huella de cada versión publicada: un texto nuevo exige una versión nueva, nunca reescribir una publicada. */
const PUBLICADAS: Readonly<Record<string, string>> = {
  '1.0': '57ea1a1c847ddfa2c4c2f8dd0dca1d8af52bc904a60b4856395265937165667b',
  '1.1': 'cd172b4bd09b62f024c02507a4850811e2909da64b3d92f69753803c05f1d8d8',
  '1.2': '8fa59fa180849eb6f4e36e1811307cb30448b4c370572fdece5cefeedb509c31',
  '1.3': 'f3d5af48fb391d56d3ac0c0859b51e73a60d717dc967f3fa55e0e70f7bb5fe21',
};

const TODO = [...DOCUMENTO.esencial, DOCUMENTO.contenido].join('\n');

describe('Política de tratamiento de datos personales (contenido)', () => {
  it('versión, vigencia y huella: el texto es exactamente el publicado en su versión (R2.12)', async () => {
    expect(DOCUMENTO.id).toBe('politica-privacidad');
    expect(DOCUMENTO.titulo).toBe('Política de tratamiento de datos personales de QTPillo');
    expect(DOCUMENTO.version).toBe('1.3');
    expect(DOCUMENTO.vigenteDesde).toBe('2026-10-01');
    expect(HUELLA_SHA256).toBe(PUBLICADAS[DOCUMENTO.version]);
    expect(await huellaSha256(DOCUMENTO.contenido)).toBe(HUELLA_SHA256);
  });

  it('la versión es la que registra cada decisión sobre la medición anónima (R2.3)', () => {
    expect(DOCUMENTO.version).toBe(VERSION_POLITICA_PRIVACIDAD);
  });

  it('declara que la IA analiza la descripción y que el proveedor la recibe (relato del ciudadano)', () => {
    expect(TODO).toContain('la inteligencia artificial analiza también la descripción que escribes');
    expect(TODO).toContain('tratada siempre como una alegación tuya no verificada');
    expect(TODO).toContain('recibe la versión difuminada de la foto, la descripción que escribes');
    expect(TODO).not.toContain('analiza la versión difuminada de la foto y, para revisar');
  });

  it('«Lo esencial» y el texto en el subconjunto de qx-markdown, con enlaces solo https', () => {
    expect(DOCUMENTO.esencial).toHaveLength(9);
    expect(DOCUMENTO.contenido).not.toMatch(/[<>\r]/);
    const enlaces = [...DOCUMENTO.contenido.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!);
    expect(enlaces.length).toBeGreaterThan(0);
    for (const destino of enlaces) expect(esEnlaceSeguro(destino), destino).toBe(true);
  });

  describe('R2.9: los seis campos del artículo 13 del Decreto 1377 de 2013', () => {
    it('1. responsable: nombre, domicilio y correo del Centro de Atención QTPillo, sin datos de demostración', () => {
      expect(TODO).toContain('**Responsable del tratamiento:** Organismo de tránsito del piloto.');
      expect(TODO).toContain('**Domicilio:** Medellín, Antioquia, Colombia.');
      expect(TODO).toContain('**Correo:** datos.personales@qtpillo.com');
      // Sin teléfono propio publicado (decisión del usuario; pendiente en HANDOVER §4) y sin rastros de demostración.
      expect(TODO).not.toMatch(/demostraci|qtpillo\.example|000 0000|01 8000|Carrera 00/i);
      expect(TODO).not.toContain('**Teléfono:**');
    });

    it('2. tratamiento y finalidades', () => {
      const titulos = indiceDocumento(DOCUMENTO).map((entrada) => entrada.texto);
      expect(titulos).toEqual(expect.arrayContaining(['Qué datos tratamos', 'Para qué usamos tus datos']));
    });

    it('3. derechos del artículo 8 de la Ley 1581 de 2012', () => {
      expect(TODO).toContain('Ley 1581 de 2012 (artículo 8)');
      for (const derecho of ['Conocer, actualizar y rectificar', 'Pedir prueba de la autorización', 'Revocar tu autorización', 'Acceder gratis']) {
        expect(TODO).toContain(derecho);
      }
    });

    it('4. área que atiende las solicitudes, con su canal y su horario', () => {
      expect(TODO).toContain(
        '**Área que atiende tus solicitudes:** Área de Protección de Datos Personales del Centro de Atención QTPillo, del Organismo de tránsito del piloto.',
      );
      expect(TODO).toContain('**Canal:** datos.personales@qtpillo.com.');
      expect(TODO).toContain('**Horario de atención:** Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos.');
    });

    it('5. procedimiento con plazos: consultas 10 + 5 y reclamos 15 + 8 días hábiles; la SIC después del responsable', () => {
      expect(TODO).toContain('máximo 10 días hábiles');
      expect(TODO).toContain('no puede superar 5 días hábiles');
      expect(TODO).toContain('máximo 15 días hábiles');
      expect(TODO).toContain('no puede superar 8 días hábiles');
      expect(TODO).toContain('Solo puedes presentar una queja ante la SIC después de hacer tu consulta o tu reclamo ante nosotros (Ley 1581 de 2012, artículo 16)');
    });

    it('6. vigencia de la política y de la base de datos', () => {
      expect(TODO).toContain(`Esta política rige desde el 1 de octubre de 2026. Versión ${DOCUMENTO.version}.`);
      expect(TODO).toContain('La base de datos de QTPillo estará vigente');
    });
  });

  it('encargados en Estados Unidos con nivel adecuado y transmisión con contrato (arts. 24 y 25)', () => {
    expect(TODO).toContain('Supabase');
    expect(TODO).toContain('us-east-2');
    expect(TODO).toContain('Hostinger');
    expect(TODO).toContain('Circular Externa 005 de 2017');
    expect(TODO).toContain('Decreto 1377 de 2013 (artículos 24 y 25)');
    expect(TODO).toContain('Open-Meteo y Overpass');
  });

  it('dato sensible facultativo, retención, cookies y almacenamiento en el teléfono y medición opt-in', () => {
    expect(TODO).toContain('responder sobre ellos sería opcional');
    expect(indiceDocumento(DOCUMENTO).map((e) => e.texto)).toEqual(
      expect.arrayContaining(['Cuánto tiempo guardamos tus datos', 'Cookies y almacenamiento en tu teléfono', 'Medición anónima de uso']),
    );
    expect(TODO).toContain('QTPillo no usa cookies');
    expect(TODO).toContain('el silencio nunca equivale a una autorización');
    expect(TODO).toContain('Control Global de Privacidad (GPC)');
  });

  describe('E13.1: la cuenta con correo y contraseña, Resend y las cookies', () => {
    it('la cuenta es opcional; la contraseña se guarda sin que nadie pueda leerla y nunca en el teléfono', () => {
      expect(TODO).toContain('Puedes reportar sin crear una cuenta.');
      expect(TODO).toContain('Si creas una cuenta, que es opcional: tu correo electrónico y tu contraseña.');
      expect(TODO).toContain('esa misma sesión pasa a ser tu cuenta, con tus reportes');
      expect(TODO).toContain('Tu contraseña se guarda protegida con un método que no se puede revertir (bcrypt).');
      expect(TODO).toContain('nadie puede leerla, ni siquiera el equipo de QTPillo');
      expect(TODO).toContain('QTPillo nunca guarda tu contraseña en tu teléfono.');
      expect(TODO).not.toMatch(/vincul/i);
    });

    it('confirmación y recuperación por correo con código y enlace, avisos de seguridad y aceptación con su versión', () => {
      expect(TODO).toContain('el código y el enlace para confirmar tu correo o crear una contraseña nueva');
      expect(TODO).toContain('los avisos de seguridad cuando cambian tu contraseña o tu correo');
      expect(TODO).toContain('La versión de los Términos y de esta política que aceptaste al crear la cuenta.');
      expect(TODO).toContain('El código y el enlace de cada correo vencen en 1 hora y sirven una sola vez.');
      expect(TODO).toContain('Cuando la cambias, cerramos tu sesión en los demás dispositivos y te avisamos por correo.');
    });

    it('Resend es encargado en Estados Unidos, envía desde el dominio propio y sin seguimiento; Supabase no envía los correos', () => {
      expect(TODO).toContain('**Resend** (Resend, Inc., Estados Unidos, región us-east-1): envía los correos de tu cuenta desde no-reply@qtpillo.com.');
      expect(TODO).toContain('no se registra si los abres ni si haces clic en sus enlaces');
      expect(TODO).toContain('Los correos de tu cuenta salen por Resend, también en Estados Unidos.');
      expect(DOCUMENTO.esencial.join('\n')).toContain('Resend, que envía los correos de tu cuenta');
      expect(TODO).not.toContain('También envía los correos para entrar a tu cuenta');
    });

    it('cookies: QTPillo no las crea ni las lee; «cookies y datos de sitios» y la __cf_bm de Cloudflare en el dominio de Supabase (E13.3)', () => {
      expect(TODO).toContain('QTPillo no usa cookies: no las crea ni las lee.');
      expect(TODO).toContain('«cookies y datos de sitios»');
      expect(TODO).toContain('__cf_bm en el dominio de Supabase (supabase.co), no en el de QTPillo. Dura 30 minutos. QTPillo no la crea ni la lee.');
    });

    it('conservación de la cuenta: mientras la mantengas o hasta que pidas suprimirla', () => {
      expect(TODO).toContain('**Tu cuenta** (tu correo, tu contraseña protegida y las versiones que aceptaste): mientras mantengas la cuenta o hasta que pidas suprimirla.');
      expect(TODO).toContain('Para suprimir la cuenta, escríbenos desde su correo.');
    });
  });

  it('RD-01: entrenar y mejorar el sistema con las fotos difuminadas, la placa, el reporte y las correcciones; R2 y la exclusión', () => {
    expect(TODO).toContain('Entrenar y mejorar el sistema, por ejemplo la lectura de placas y la propuesta del código');
    expect(TODO).toContain('las fotos difuminadas, la placa leída del vehículo reportado, los datos del reporte y las correcciones del personal');
    expect(TODO).toContain('nunca incluye la foto original, tu ubicación exacta, la descripción que escribes ni tus datos de contacto');
    expect(TODO).toContain('**Cloudflare** (Cloudflare, Inc.), con su servicio de almacenamiento R2');
    expect(indiceDocumento(DOCUMENTO).map((e) => e.texto)).toContain('Excluir tus fotos del entrenamiento');
    expect(TODO).toContain('con la casilla «Excluir mis fotos del entrenamiento», o después, desde «Mis reportes»');
    expect(TODO).toContain('La exclusión no se puede deshacer y no cambia el trámite de tu reporte.');
    expect(TODO).toContain('- Excluir tus fotos del entrenamiento, al reportar o después.');
    expect(TODO).not.toContain('No usamos tus fotos para entrenar');
  });

  it('veracidad: toda aprobación la revisa una persona y el cierre automático se explica', () => {
    expect(TODO).toContain('Ninguna infracción se aprueba sin que una persona la revise');
    expect(TODO).not.toMatch(/siempre decide una persona|cada decisión la toma una persona/i);
    expect(TODO).toContain('«No verificable»');
    expect(TODO).not.toMatch(/[!¡]/);
  });

  it('lectura en voz alta: la voz del dispositivo no saca el texto del equipo; la de QTPillo no guarda ni el texto ni el audio', () => {
    expect(DOCUMENTO.contenido).toContain('\n### Lectura en voz alta (opcional)\n');
    expect(TODO).toContain('Con la voz de tu dispositivo, el texto no sale de tu equipo.');
    expect(TODO).toContain('La opción inicial, «Automática», usa la voz de tu dispositivo cuando funciona bien y, si no, la de QTPillo.');
    expect(TODO).toContain('No guardamos ni el texto ni el audio, ni los enviamos a otros servicios.');
    expect(TODO).toContain('- Leer en voz alta el contenido de QTPillo cuando lo pides.');
    expect(TODO).toContain('**Texto que se lee con la voz de QTPillo:** no se guarda, y el audio tampoco.');
    // Sin nombrar el motor ni el modelo de la voz, como la Declaración de accesibilidad.
    expect(TODO).not.toMatch(/es_[A-Z]{2}-|piper|carlfm|onnx/i);
  });
});
