import type { DocumentoLegal } from '../../../compartido/ui/documento-legal.logica';
import { VERSION_TERMINOS } from './version-terminos';

/**
 * Términos y condiciones de uso de QTPillo (R2.10): condiciones, alcances y límites de uso, derechos y deberes, límites de
 * responsabilidad, la cuenta opcional con correo y contraseña, contacto y aceptación electrónica (Ley 527 de 1999). Su
 * versión es `VERSION_TERMINOS`, la que se registra al crear una cuenta.
 *
 * Texto publicado: «Lo esencial» en `esencial` y el resto en `contenido`, en el subconjunto de `qx-markdown`. Cambiar
 * una sola letra exige una versión nueva y su huella: la spec recalcula la huella y la compara con las publicadas.
 */
export const DOCUMENTO: DocumentoLegal = {
  id: 'terminos',
  titulo: 'Términos y condiciones de uso de QTPillo',
  version: VERSION_TERMINOS,
  vigenteDesde: '2026-09-29',
  esencial: [
    'QTPillo es un piloto para reportar infracciones de tránsito con fotos que tomas en vivo desde tu celular. Quipux opera su tecnología.',
    'QTPillo no pone multas. Ninguna infracción se aprueba sin que una persona la revise, y la autoridad de tránsito decide si inicia un proceso.',
    'Tu seguridad va primero: nunca reportes mientras conduces y no confrontes a nadie.',
    'Reporta solo hechos reales que veas desde el espacio público.',
    'QTPillo no atiende emergencias. Si hay una emergencia, llama al 123.',
    'Para reportar no necesitas una cuenta. Si creas una, es personal: cuida tu contraseña y no la compartas.',
    'Protegemos tu evidencia con la huella de cada foto y una cadena de custodia, que permiten comprobar que nadie la cambió.',
    'Tratamos tus datos según la Política de tratamiento de datos personales.',
  ],
  contenido: `## Qué es QTPillo y quién lo opera

QTPillo es una aplicación web que abres desde el navegador de tu celular, en app.qtpillo.com, y que también puedes instalar. Con ella tomas fotos en vivo de una posible infracción de tránsito y las envías como reporte.

QTPillo es un piloto: una prueba del servicio, con alcance y duración limitados.

- **Quipux S.A.S.** desarrolla y opera la tecnología de QTPillo. Su dirección es Carrera 43A n.º 3 Sur-130, Medellín.
- **El Organismo de tránsito del piloto** es el responsable del tratamiento de tus datos y quien decide si inicia un proceso con los reportes aprobados.

## Aceptación de estos términos

- Puedes consultar la información pública de QTPillo sin aceptar nada, por ejemplo, el catálogo de infracciones o la verificación de un expediente.
- Para enviar un reporte, aceptas estos términos y la autorización de tratamiento de datos personales con una acción clara: tocar «Acepto y continúo». Abrir la aplicación o no responder no cuenta como aceptación.
- Para crear una cuenta, aceptas estos términos y la Política de tratamiento de datos personales al marcar la casilla de autorización del formulario. Guardamos con tu cuenta la versión de cada documento que aceptaste.
- La ley colombiana reconoce los acuerdos que se hacen por medios electrónicos (Ley 527 de 1999, artículo 14).

## Versiones y cambios

- Cada versión de estos términos tiene un número, una fecha de vigencia y una huella: un código que se calcula con el texto exacto. Si cambia una sola letra, la huella cambia. Así puedes comprobar que el texto que aceptaste es el mismo que publicamos.
- Si cambiamos estos términos, publicamos la versión actualizada con su número, su fecha y su huella.
- Si un cambio afecta tus derechos, te avisamos antes de que empiece a aplicar y te pedimos aceptarlo antes de tu siguiente reporte.

## Quién puede usar QTPillo

- Cualquier persona puede consultar la información pública y verificar un expediente.
- Para reportar necesitas un celular con cámara y ubicación. Si no tienes internet al tomar la foto, el reporte se envía después.
- No necesitas crear una cuenta ni dar tu nombre para reportar: QTPillo usa una sesión anónima en tu teléfono. Si quieres ver tus reportes desde otro dispositivo, puedes crear una cuenta con tu correo y una contraseña. Los reportes de tu sesión anónima pasan a tu cuenta.
- QTPillo está pensado para personas mayores de edad y no verifica la edad de quien lo usa. Si tienes menos de 18 años, solo puedes reportar o crear una cuenta con la autorización y el acompañamiento de tu madre, tu padre o tu representante legal.

## Tu cuenta

- La cuenta es opcional. Para crearla, confirmas tu correo con el código o el enlace que te enviamos y eliges una contraseña de al menos 8 caracteres que no sea una contraseña común ni tu correo.
- La cuenta es personal: no la compartas ni uses la de otra persona.
- Mantén tu contraseña en secreto y no la uses en otros servicios.
- Nadie de QTPillo te pedirá por correo, por teléfono ni por mensajes tu contraseña o los códigos que te enviamos: solo los escribes en QTPillo. Nuestros correos llegan desde no-reply@qtpillo.com.
- Te avisamos por correo cuando cambian la contraseña o el correo de tu cuenta.
- Si olvidaste tu contraseña, si recibes un aviso de un cambio que no hiciste o si crees que otra persona entró a tu cuenta, crea una contraseña nueva con «¿Olvidaste tu contraseña?». Al cambiarla, cerramos la sesión en los demás dispositivos. Si no puedes recuperar tu cuenta, escríbenos por los canales de «Atención a la ciudadanía».
- En «Mi cuenta» puedes cambiar tu contraseña y cerrar la sesión en este dispositivo o en todos. Para suprimir tu cuenta, escríbenos desde el correo de la cuenta.

## Cómo reportar de forma segura y responsable

Tu seguridad y la de las demás personas están por encima de cualquier reporte.

- **Nunca reportes mientras conduces.** Si vas manejando, pide a un acompañante que tome la foto o detente en un lugar seguro y permitido.
- **No confrontes a nadie.** No discutas ni reclames a conductores u otras personas. Si la situación se pone tensa, aléjate.
- **Toma las fotos desde el espacio público.** No entres a propiedades privadas ni fotografíes el interior de casas, locales o vehículos.
- **No te pongas en riesgo.** No te pares en la vía, no cruces por lugares peligrosos y no te acerques a vehículos en movimiento.
- **Reporta solo hechos reales.** Toma la foto en el momento en que ves la infracción. No prepares escenas ni modifiques las fotos.
- **Respeta a las demás personas.** Enfoca el vehículo, no a las personas. No publiques ni compartas las fotos fuera de QTPillo. Quien revisa tus fotos las ve con los rostros y las placas de terceros ocultos.
- **Usa QTPillo solo para lo que es.** No lo uses para perseguir, vigilar o molestar a una persona.

## Lo que QTPillo no es

- **No es un canal de emergencias.** Si hay un accidente, una persona herida o un peligro inmediato, llama a la Línea 123.
- **No pone multas ni comparendos.** Tu reporte es información que la autoridad de tránsito valora. La ley dice que las multas no pueden imponerse a una persona distinta de quien cometió la infracción (Ley 769 de 2002, artículo 129), y la Corte Constitucional estableció que para sancionar hay que demostrar la responsabilidad de esa persona (Sentencia C-038 de 2020).
- **No es un sistema de fotomultas.** Los sistemas automáticos y semiautomáticos de detección de infracciones deben cumplir criterios técnicos y tener autorización de la Agencia Nacional de Seguridad Vial (Ley 1843 de 2017). QTPillo no es uno de esos sistemas.
- **La inteligencia artificial no sanciona.** La tecnología revisa si la evidencia es auténtica y propone el código de la infracción según la Resolución 3027 de 2010. Ninguna infracción se aprueba sin que una persona la revise. Si la tecnología no logra verificar la evidencia, o la foto ya se había recibido, el reporte se cierra sin revisión de una persona; eso no es una acusación.
- **La autoridad de tránsito decide si inicia un proceso.** Ese proceso sigue sus propias reglas y garantías y ocurre por fuera de QTPillo.

## Tu evidencia

- **Qué guardamos.** Las fotos que tomas (de 1 a 3), con su fecha, hora, ubicación y precisión y la marca y el modelo del teléfono; la hora en que recibimos el reporte; datos de la captura, como el sistema operativo y los ajustes de la cámara; la huella del dispositivo; el vehículo que marcaste, y el tipo de vehículo y la descripción, si los das. El detalle está en la Política de tratamiento de datos personales.
- **Huella de la foto.** Antes de enviar cada foto, tu teléfono calcula su huella: un código que cambia si la foto cambia. Con ella comprobamos que la foto que recibimos es la misma que salió de tu teléfono.
- **Cadena de custodia.** Cada paso de tu reporte queda anotado en orden, con fecha y hora: cuándo llegó, cuándo se analizó y cuándo se decidió. Nadie puede borrar ni cambiar un paso sin que se note.
- **Verificación pública.** Cualquier persona con el número de expediente puede comprobar que la evidencia no cambió. Esa consulta muestra la ciudad, el estado, las fechas y, si el reporte fue aprobado, el código de la infracción. No muestra fotos, ubicación, placas ni datos de quien reportó.
- **Conservación.** Guardamos tus datos por los plazos de la Política de tratamiento de datos personales. Por ejemplo, las fotos originales se borran 90 días después de la decisión final.

## Uso indebido

- QTPillo parte de la buena fe de quien reporta.
- Si la tecnología no logra verificar un reporte, este queda como «No verificable». Eso no es una acusación: puede pasar por poca luz, una foto movida, un reflejo o una falla técnica.
- Para proteger el servicio, QTPillo limita cuántos reportes se pueden enviar desde una misma cuenta y un mismo teléfono en cierto tiempo. Si llegas al límite, tu reporte queda guardado en el teléfono y se envía más tarde.
- Si una cuenta usa QTPillo en contra de estos términos, el responsable puede tomar medidas proporcionales, como no dar trámite a sus reportes o bloquear su acceso.
- Presentar información falsa o manipulada para engañar a una autoridad puede tener consecuencias legales. Por ejemplo, el Código Penal sanciona el fraude procesal, que consiste en inducir en error a un servidor público por cualquier medio fraudulento para obtener una decisión contraria a la ley (artículo 453). Además, la Ley 2502 de 2025 aumenta la sanción de la falsedad personal cuando se usa inteligencia artificial para suplantar a una persona.

## Funcionamiento sin conexión

- Si no tienes internet al enviar un reporte, tu teléfono lo guarda y lo envía cuando vuelve la conexión y tienes QTPillo abierto.
- Mientras tanto, lo ves en «Mis reportes» como pendiente de envío. Los reportes de tu sesión que esperan conexión no se borran solos.
- El número de expediente se asigna cuando el reporte llega a nuestros servidores.
- Si un reporte guardado ya no se puede enviar desde tu sesión, por ejemplo porque cerraste la sesión o porque no fue aceptado, puedes descartarlo. Si no lo haces, QTPillo lo borra la próxima vez que lo abras, pasados 7 días desde la foto.
- Si cambia la autorización de tratamiento de datos, debes aceptarla para enviar lo que tienes guardado.
- Los reportes guardados incluyen tus fotos y la ubicación. Protege tu teléfono con bloqueo de pantalla.

## Disponibilidad del piloto

- QTPillo es un piloto. Puede tener interrupciones, cambios o pausas por mantenimiento, mejoras o seguridad.
- No garantizamos que el servicio esté disponible siempre ni que funcione en todos los teléfonos y navegadores.
- Durante el piloto, los correos de la cuenta tienen un cupo de envíos limitado. Si se agota, un correo puede tardar o no llegarte: revisa tu carpeta de correo no deseado y pide otro pasado un minuto.
- Si el piloto termina, lo anunciaremos en QTPillo y trataremos tus datos según la Política de tratamiento de datos personales.

## Propiedad intelectual

- El software, la marca Quipux y los contenidos de QTPillo están protegidos por las normas de derechos de autor y de propiedad industrial.
- Tus fotos siguen siendo tuyas. Al enviarlas, autorizas su uso solo para los fines que explicamos en la Política de derechos de autor y autorización de uso.

## Responsabilidad

- Eres responsable de la información que envías y de cumplir las normas de tránsito y de convivencia mientras usas QTPillo.
- Si tienes una cuenta, eres responsable de custodiar tu contraseña y de cambiarla si crees que otra persona la conoce.
- Las decisiones sobre procesos de tránsito son de la autoridad competente.
- QTPillo no responde por fallas de tu teléfono, de tu conexión a internet ni de servicios que no controla.
- Nada en estos términos limita los derechos que la ley colombiana te reconoce.

## Datos personales

- Tratamos tus datos según la Ley 1581 de 2012, la autorización que aceptas al reportar o al crear tu cuenta y la Política de tratamiento de datos personales.
- Supabase, sobre Amazon Web Services, guarda los datos, las fotos y las cuentas; Hostinger aloja la aplicación y el análisis, y Resend envía los correos de las cuentas. Los tres están en Estados Unidos, país con nivel adecuado de protección según la Superintendencia de Industria y Comercio.
- El servicio de inteligencia artificial de Quipux y los servicios públicos de clima y de mapas también reciben datos. Si alguno trata datos en otro país, al aceptar la autorización de tratamiento de datos autorizas ese envío de forma expresa.
- En el Centro de privacidad puedes ver, descargar y borrar lo que QTPillo guarda en tu teléfono.

## Ley aplicable

Estos términos se rigen por las leyes de la República de Colombia.

## Peticiones, quejas, reclamos, sugerencias y denuncias

Puedes presentar peticiones respetuosas por cualquiera de nuestros canales de atención. El derecho de petición también se puede ejercer ante organizaciones privadas (Ley 1755 de 2015, artículo 32).

### Plazos para responder

Los plazos se cuentan en días hábiles desde que recibimos tu petición (Ley 1755 de 2015, artículo 14).

- Petición general: 15 días hábiles.
- Petición de documentos o de información: 10 días hábiles.
- Consulta sobre temas a nuestro cargo: 30 días hábiles.
- Si no podemos responder a tiempo, te avisamos antes de que venza el plazo, te explicamos por qué y te decimos cuándo responderemos. Ese plazo no puede ser mayor al doble del plazo inicial.
- Si tu solicitud es sobre tus datos personales, aplican los plazos de la Ley 1581 de 2012: las consultas se responden en 10 días hábiles, ampliables hasta 5 días hábiles más, y los reclamos en 15 días hábiles, ampliables hasta 8 días hábiles más.

## Contacto

- Centro de Atención QTPillo, en Medellín, Antioquia, Colombia.
- Correo: atencion@qtpillo.com
- Horario: Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos.
- Todos los canales de atención están en «Atención a la ciudadanía».`,
};

/** SHA-256 (UTF-8, hexadecimal) de `DOCUMENTO.contenido`. */
export const HUELLA_SHA256 = '7f6f2622b0a7bde0c1417dd5d609ebf70eaebd8742720ac12e3b73358b696da0';
