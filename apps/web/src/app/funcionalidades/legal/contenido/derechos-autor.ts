import type { DocumentoLegal } from '../../../compartido/ui/documento-legal.logica';

/**
 * Política de derechos de autor y autorización de uso (R2.11): titularidad y licencias (código, marca, íconos, fuentes),
 * autorización de uso de las fotos limitada a su finalidad y reutilización de las cifras públicas.
 *
 * Texto publicado: «Lo esencial» en `esencial` y el resto en `contenido`, en el subconjunto de `qx-markdown`. Cambiar
 * una sola letra exige una versión nueva y su huella: la spec recalcula la huella y la compara con las publicadas.
 */
export const DOCUMENTO: DocumentoLegal = {
  id: 'derechos-autor',
  titulo: 'Política de derechos de autor y autorización de uso',
  version: '1.0',
  vigenteDesde: '2026-09-27',
  esencial: [
    'El software, la marca y los contenidos de QTPillo tienen dueño y están protegidos.',
    'Puedes reutilizar los textos informativos y los datos abiertos de «QTPillo en cifras» si citas la fuente.',
    'Tus fotos siguen siendo tuyas. Solo autorizas su uso para tramitar tu reporte, verificarlo y producir estadísticas sin datos personales.',
    'Usamos tipografías, íconos y programas de código abierto con licencias que permiten este uso.',
    'Si ves un uso indebido de nuestros contenidos o de una evidencia, escríbenos.',
  ],
  contenido: `## A quién pertenece QTPillo

- **El software de QTPillo**, con su código, su diseño y su interfaz, está protegido por las normas de derecho de autor y pertenece a Quipux S.A.S. o a quienes tengan sus derechos.
- **La marca Quipux**, sus logos y su identidad visual pertenecen a Quipux S.A.S.
- **El nombre QTPillo y su logo** identifican este piloto.
- **Los textos, guías, ilustraciones y demás contenidos** de QTPillo pertenecen a sus autores o a quien tenga sus derechos.

No puedes copiar, modificar ni distribuir el software, ni usar las marcas o los logos, sin autorización previa y por escrito de su titular.

## Licencias de terceros

QTPillo usa piezas creadas por otras personas, con licencias que permiten este uso:

- **Tipografías Lato y JetBrains Mono:** SIL Open Font License 1.1. La aplicación las sirve desde su propio servidor.
- **Íconos Lucide:** licencia ISC.
- **Bibliotecas de código abierto:** con licencias permisivas, como MIT, Apache 2.0 e ISC. Puedes pedir la lista completa, con la licencia de cada una, por los canales de atención.
- **Modelos de inteligencia artificial:** los que funcionan en nuestros servidores tienen licencias de código abierto, y los servicios de inteligencia artificial en la nube se usan bajo contrato con su proveedor. No usamos modelos con licencias que obliguen a publicar el código del servicio, como la AGPL.

Los nombres y marcas de entidades públicas y de otras organizaciones que mencionamos pertenecen a sus titulares. QTPillo no usa sus logos ni sus escudos.

## Qué puedes reutilizar

- **Textos informativos**, como «Cómo funciona» y las guías de ayuda.
- **Datos abiertos de «QTPillo en cifras»**, que no contienen datos personales.

Puedes copiarlos y compartirlos sin cambiar su sentido, siempre que cites la fuente así: «Fuente: QTPillo, piloto operado por Quipux», con la fecha en que los consultaste.

No puedes:

- Usar el software, las marcas o los logos sin autorización.
- Reutilizar fotos de evidencias.
- Presentar un texto de QTPillo modificado como si fuera oficial.
- Dar a entender que QTPillo, Quipux o una autoridad respaldan tu contenido.

## Tu evidencia

- **Sigues siendo autor de tus fotos.** Al enviarlas no nos cedes tus derechos de autor.
- **No publicamos tus fotos.** La verificación pública no muestra imágenes.
- **No usamos tus fotos para entrenar modelos de inteligencia artificial.**
- **Tus fotos pueden mostrar a otras personas.** Por eso quien las revisa las ve con los rostros y las placas de terceros ocultos, y te pedimos no compartirlas fuera de QTPillo.

### Para qué autorizas el uso de tus fotos

Al enviar un reporte, autorizas el uso de tus fotos, sin costo y sin exclusividad, solo para:

- Tramitar tu reporte: análisis, revisión, decisión y consulta de la autoridad de tránsito.
- Verificar la integridad de la evidencia.
- Producir estadísticas sin datos personales a partir de los resultados del trámite, según la Política de tratamiento de datos personales.

Esta autorización dura lo mismo que los plazos de conservación de la Política de tratamiento de datos personales.

## Cómo reportar un uso indebido

Escríbenos si ves que alguien usa contenidos de QTPillo sin autorización, se hace pasar por QTPillo o publica fotos de un reporte.

- **Correo:** atencion@qtpillo.example (dato de demostración: todavía no recibe mensajes).
- **Incluye:** dónde lo viste (con el enlace, si lo tienes), qué contenido es, la fecha y un correo para responderte.
- **Plazo:** te respondemos en máximo 15 días hábiles (Ley 1755 de 2015, artículo 14).
- **Si se trata de tus datos personales,** escribe a datos.personales@qtpillo.example (dato de demostración).`,
};

/** SHA-256 (UTF-8, hexadecimal) de `DOCUMENTO.contenido`. */
export const HUELLA_SHA256 = '9636842a4d26f05fc50c7586f21215affa86e94ec6ce75b55b1ca43e6a3cfdc1';
