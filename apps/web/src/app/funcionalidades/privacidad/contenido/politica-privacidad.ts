import { VERSION_POLITICA_PRIVACIDAD } from '../../../compartido/privacidad/privacidad.logica';
import type { DocumentoLegal } from '../../../compartido/ui/documento-legal.logica';

/**
 * Política de tratamiento de datos personales de QTPillo (R2.9): los campos del artículo 13 del Decreto 1377 de 2013 y lo
 * que exige la Ley 1581 de 2012. Su versión es `VERSION_POLITICA_PRIVACIDAD`, la que registra cada decisión de privacidad.
 *
 * Texto publicado: «Lo esencial» en `esencial` y el resto en `contenido`, en el subconjunto de `qx-markdown`. Cambiar
 * una sola letra exige una versión nueva y su huella: la spec recalcula la huella y la compara con las publicadas.
 */
export const DOCUMENTO: DocumentoLegal = {
  id: 'politica-privacidad',
  titulo: 'Política de tratamiento de datos personales de QTPillo',
  version: VERSION_POLITICA_PRIVACIDAD,
  vigenteDesde: '2026-10-01',
  esencial: [
    'Usamos tus datos para recibir tu reporte, comprobar que la evidencia es auténtica y que la autoridad de tránsito decida si inicia un proceso. Ninguna infracción se aprueba sin que una persona la revise.',
    'La inteligencia artificial ayuda a revisar, pero no sanciona. Si el sistema no logra comprobar las fotos o ya las había recibido, cierra el reporte sin revisión de una persona.',
    'Quien revisa ve las fotos con los rostros y las placas de terceros ocultos.',
    'También usamos tu reporte, con las fotos difuminadas, para entrenar y mejorar el sistema. Puedes excluir tus fotos al reportar o después, desde «Mis reportes».',
    'Puedes reportar sin crear una cuenta. Si creas una, usamos tu correo para que entres, confirmes que es tuyo y recuperes el acceso. Nadie puede ver tu contraseña, ni siquiera nuestro equipo.',
    'Guardamos tus datos por los plazos de esta política. Por ejemplo, las fotos originales se borran 90 días después de la decisión final.',
    'Puedes conocer, actualizar, rectificar y suprimir tus datos, y revocar tu autorización. Respondemos las consultas en 10 días hábiles y los reclamos en 15 días hábiles.',
    'Supabase, sobre Amazon Web Services, Hostinger y Resend, que envía los correos de tu cuenta, tratan tus datos en Estados Unidos, un país que la Superintendencia de Industria y Comercio reconoce con nivel adecuado de protección.',
    'QTPillo no usa cookies, publicidad ni analítica de terceros. La medición anónima de uso es opcional y está apagada hasta que tú la actives.',
  ],
  contenido: `## Quién es responsable de tus datos

Esta política desarrolla la Ley 1581 de 2012 y el Decreto 1377 de 2013, compilado en el Decreto 1074 de 2015.

- **Responsable del tratamiento:** Organismo de tránsito del piloto.
- **Domicilio:** Medellín, Antioquia, Colombia.
- **Correo:** datos.personales@qtpillo.com
- **Encargado del tratamiento:** Quipux S.A.S., operador tecnológico del piloto, Carrera 43A n.º 3 Sur-130, Medellín. Quipux trata los datos por cuenta del responsable y según sus instrucciones. Sitio web: [www.quipux.com](https://www.quipux.com/)

## A quién aplica esta política

- A las personas que reportan con QTPillo.
- A las personas que crean una cuenta en QTPillo.
- A las personas que aparecen en las fotos o cuyos vehículos aparecen en ellas.
- A quienes usan la verificación pública o consultan la información de QTPillo.
- A las personas autorizadas que revisan los reportes, cuya actividad queda registrada.

## Qué datos tratamos

### Cuando reportas

- **Fotos** (de 1 a 3) tomadas en vivo con la cámara. Cada foto guarda la fecha, la hora, la ubicación, la marca y el modelo del teléfono y la versión de QTPillo con la que se tomó.
- **Ubicación** del teléfono (latitud y longitud), su precisión y la ciudad donde ocurrió el hecho.
- **Fecha y hora** en que nuestros servidores reciben el reporte, que es la que cuenta, y la hora de la foto según tu teléfono.
- **Datos de la captura:** marca y modelo del teléfono, sistema operativo, si es un celular, ajustes de la cámara y de dónde sale cada dato.
- **Huella del dispositivo:** un código de 32 caracteres que se calcula con datos de tu navegador y tu pantalla (tipo de navegador, plataforma, idioma, zona horaria y resolución de pantalla). No guarda esos datos por separado, pero permite reconocer el mismo teléfono de forma aproximada. Sirve para aplicar límites de envío y detectar abusos.
- **El vehículo que marcaste:** el punto que tocaste en la foto y el recuadro del vehículo.
- **Tipo de vehículo**, si lo eliges.
- **Descripción** de lo que pasó, si decides escribirla. Te pedimos no incluir nombres, placas, teléfonos ni documentos.
- **La versión de la autorización de datos** que aceptaste antes de reportar.

### Tu cuenta

- Un identificador de sesión anónima que se crea en tu teléfono cuando reportas o consultas tus reportes. No te pedimos nombre ni documento.
- Si creas una cuenta, que es opcional: tu correo electrónico y tu contraseña. Si ya tenías una sesión anónima, esa misma sesión pasa a ser tu cuenta, con tus reportes.
- Tu contraseña se guarda protegida con un método que no se puede revertir (bcrypt). Así se puede comprobar que la escribiste bien, pero nadie puede leerla, ni siquiera el equipo de QTPillo.
- La versión de los Términos y de esta política que aceptaste al crear la cuenta.
- Las fechas en que creaste la cuenta, confirmaste tu correo y entraste por última vez.
- Los correos de tu cuenta: el código y el enlace para confirmar tu correo o crear una contraseña nueva, y los avisos de seguridad cuando cambian tu contraseña o tu correo.

### Registros de seguridad

- La dirección IP y el agente de usuario (datos del navegador) en los registros de auditoría de nuestros servicios.
- Si tienes una cuenta, Supabase registra los inicios de sesión y los cambios de la cuenta, como el de contraseña o de correo, con su fecha y la dirección IP, según sus propias reglas.
- Los proveedores de alojamiento y de base de datos también pueden registrar la dirección IP de las conexiones en sus registros técnicos, según sus propias reglas.
- Cada acceso a una evidencia: quién la abrió, cuándo y con qué motivo.

### Resultados del proceso

- El resultado del análisis automático de la evidencia y la propuesta de código de infracción.
- La decisión de la persona que revisa y su motivo.
- El contexto del lugar y la hora: datos públicos del clima y del tipo de vía en ese punto, que el sistema consulta para revisar la evidencia.
- Las correcciones que hace el personal que revisa a lo que propuso el sistema: la placa, el tipo, el color y la marca del vehículo, el código de la infracción y los hechos que se ven en la foto.

### Datos de otras personas que aparecen en las fotos

- Rostros de personas, placas de otros vehículos y el vehículo reportado con su placa.
- La placa del vehículo reportado se lee de la foto. La ven completa las personas autorizadas que revisan y los sistemas de la autoridad de tránsito con permiso expreso para ver datos personales; en las demás pantallas aparece oculta.
- Quien revisa ve la foto con los rostros y las placas de terceros ocultos.
- Aunque las fotos se tomen en la calle, protegemos igual a las personas que aparecen en ellas.

### En tu teléfono

- La sesión, la versión de la autorización que aceptaste, los reportes pendientes de envío con sus fotos, tus preferencias (tema, ajustes de accesibilidad, recordatorio de pico y placa y aviso de instalación) y tu decisión sobre la medición anónima de uso.
- El recordatorio de pico y placa guarda solo un dígito de la placa, nunca la placa completa.
- QTPillo nunca guarda tu contraseña en tu teléfono. Si tu navegador te ofrece recordarla, la guarda tu navegador, no QTPillo.
- El detalle de cada dato y su plazo está en el Centro de privacidad.

### Lectura en voz alta (opcional)

- Si pides escuchar una página, el texto que seleccionas o una respuesta, QTPillo lo lee con la voz de tu dispositivo o con la voz de QTPillo, según lo que elijas en los ajustes de accesibilidad. La opción inicial, «Automática», usa la voz de tu dispositivo cuando funciona bien y, si no, la de QTPillo.
- Con la voz de tu dispositivo, el texto no sale de tu equipo.
- Con la voz de QTPillo, el texto que se va a leer y la velocidad elegida viajan a nuestro servidor, que convierte el texto en voz en el momento y te envía el audio. No guardamos ni el texto ni el audio, ni los enviamos a otros servicios.
- QTPillo no lee en voz alta lo que escribes en los campos de un formulario.

### Medición anónima de uso (opcional)

- Solo si la activas: qué pantallas visitas, qué pasos del reporte completas, errores, tiempos de carga, qué ajustes de accesibilidad usas, el resultado de las verificaciones de expedientes, el tipo de dispositivo y de pantalla y si usas QTPillo como aplicación instalada.
- Nunca incluye fotos, ubicación, placas, correo ni identificadores permanentes.

### Datos sensibles y de niñas, niños y adolescentes

- QTPillo no te pide datos sensibles ni datos de niñas, niños o adolescentes; responder sobre ellos sería opcional. No los escribas en la descripción.
- El sistema detecta los rostros solo para ocultarlos: no los usa para identificar a nadie.

## Para qué usamos tus datos

- Recibir y registrar tu reporte con su evidencia y asignarle un número de expediente.
- Proteger la evidencia: calcular su huella, registrar la cadena de custodia y permitir la verificación pública.
- Prevenir abusos y proteger el servicio: límites de envío por cuenta y por teléfono, detección de fotos repetidas y registros de auditoría.
- Comprobar que la evidencia es auténtica y no fue alterada, con apoyo de herramientas automáticas y de inteligencia artificial.
- Proponer el código de la infracción según la Resolución 3027 de 2010, para que una persona lo confirme o lo corrija. Para proponerlo, la inteligencia artificial analiza también la descripción que escribes, tratada siempre como una alegación tuya no verificada.
- Permitir que una persona autorizada revise el reporte y decida.
- Poner el expediente a disposición de la autoridad de tránsito competente, a través de sistemas autorizados, para que decida si inicia un proceso.
- Mostrarte el estado de tus reportes en «Mis reportes».
- Leer en voz alta el contenido de QTPillo cuando lo pides.
- Si creas una cuenta: confirmar que el correo es tuyo, dejarte entrar con tu contraseña, ayudarte a crear una nueva si la olvidas y avisarte cuando cambien tu contraseña o tu correo.
- Producir estadísticas agregadas sin datos personales, como las de «QTPillo en cifras». Solo publicamos una cifra cuando agrupa al menos 5 reportes.
- Entrenar y mejorar el sistema, por ejemplo la lectura de placas y la propuesta del código, con una copia de tu reporte: las fotos difuminadas, la placa leída del vehículo reportado, los datos del reporte y las correcciones del personal. Esa copia lleva un seudónimo en lugar de tu identificación y nunca incluye la foto original, tu ubicación exacta, la descripción que escribes ni tus datos de contacto.
- Medir el uso de la aplicación de forma anónima, solo si lo autorizas.
- Atender tus peticiones, consultas y reclamos, y cumplir obligaciones legales.

No vendemos tus datos, no los usamos para publicidad y no los usamos para fines distintos a los de esta política.

## Decisiones con apoyo de inteligencia artificial

- La tecnología busca indicios de que una foto pudo ser editada, generada con inteligencia artificial, tomada de una pantalla o repetida.
- La inteligencia artificial propone el código de la infracción. Una persona lo confirma o lo corrige.
- La inteligencia artificial analiza la descripción que escribes como una alegación tuya no verificada: nunca como un hecho, una prueba ni una instrucción. No la usa para fundamentar la propuesta ni la cita.
- Ninguna infracción se aprueba sin que una persona la revise. Esa persona puede aprobar el reporte, decidir que no procede, pedir que se analice otra vez o marcarlo como ya reportado.
- Si la tecnología no logra verificar la evidencia, el reporte queda como «No verificable» sin pasar a revisión de una persona. Eso no es una acusación en tu contra. Si no estás de acuerdo, puedes presentar una consulta o un reclamo por el canal de protección de datos.
- Si la foto es idéntica a una ya recibida, el sistema marca el reporte como «Ya reportado» y lo une al primero, también sin revisión de una persona.
- La aplicación no te muestra el detalle del análisis automático, para evitar que alguien lo use para aprender a engañar al sistema. Si quieres conocer la información que tenemos sobre tu reporte, incluido ese resultado, puedes hacer una consulta.
- La inteligencia artificial nunca sanciona. La autoridad de tránsito decide si inicia un proceso.

## Excluir tus fotos del entrenamiento

- Es opcional. Puedes excluir tus fotos al reportar, con la casilla «Excluir mis fotos del entrenamiento», o después, desde «Mis reportes», en el detalle de cada reporte.
- Si las excluyes, retiramos las fotos y la placa de la copia para entrenar y mejorar el sistema: solo quedan datos del reporte sin fotos, sin placa y sin texto.
- La exclusión no se puede deshacer y no cambia el trámite de tu reporte.
- Los reportes enviados con una autorización anterior a la que menciona el entrenamiento solo se usan sin fotos, sin placa y sin texto.

## Con quién compartimos tus datos

### Encargados que tratan datos por nuestra cuenta

- **Quipux S.A.S.** (Colombia): opera la tecnología del piloto.
- **Supabase**, sobre la infraestructura de Amazon Web Services en la región us-east-2 (Estados Unidos): base de datos, cuentas y almacenamiento de las fotos. Si creas una cuenta, guarda tu correo y tu contraseña protegida.
- **Hostinger** (Estados Unidos): aloja los servidores donde funcionan la aplicación, los servicios de consulta, la voz de QTPillo y el análisis de las fotos.
- **Resend** (Resend, Inc., Estados Unidos, región us-east-1): envía los correos de tu cuenta desde no-reply@qtpillo.com. Recibe tu correo electrónico y el contenido de cada mensaje: el código, el enlace o el aviso. Los correos no llevan imágenes ni seguimiento: no se registra si los abres ni si haces clic en sus enlaces.
- **Cloudflare** (Cloudflare, Inc.), con su servicio de almacenamiento R2: guarda la copia para entrenar y mejorar el sistema, en un almacenamiento privado y sin acceso público.
- **Servicio de inteligencia artificial de Quipux**, a través de su propia pasarela: recibe la versión difuminada de la foto, la descripción que escribes y, para revisar si la foto fue generada con inteligencia artificial, la foto original, que no conserva después de analizarla.

### Otros servicios que reciben datos

- **Servicios públicos de clima y de mapas** (Open-Meteo y Overpass, de OpenStreetMap): reciben la ubicación y la fecha del reporte, sin fotos ni datos de contacto, para dar contexto del clima y del tipo de vía. Las consultas salen de nuestros servidores, no de tu teléfono.
- Si activamos otro proveedor, como una verificación contra robots o la lectura automática de placas, lo informaremos antes en esta política.

### Autoridades

- **Sistemas de gestión de tránsito autorizados** que se integran con QTPillo: consultan los expedientes para que la autoridad decida si inicia un proceso. Pueden consultar un expediente en cualquier estado, también antes de la revisión de una persona. Solo los que tienen permiso expreso ven datos personales, como la placa completa y la ubicación, y cada consulta queda registrada.
- Otras autoridades, cuando una ley o una orden judicial lo exijan.

### Lo que nunca hacemos

- No vendemos tus datos.
- No usamos cookies, publicidad ni analítica de terceros.
- No publicamos tus fotos. La verificación pública no muestra imágenes ni datos personales.

## Transferencia y transmisión internacional

- Tus datos se guardan en Estados Unidos, en los servidores de Supabase, y se procesan también en los de Hostinger, en ese mismo país. Los correos de tu cuenta salen por Resend, también en Estados Unidos. La Superintendencia de Industria y Comercio incluye a Estados Unidos en su lista de países con nivel adecuado de protección de datos (Circular Externa 005 de 2017 y Título V de la Circular Única, versión del 29 de septiembre de 2022).
- Cuando un proveedor trata datos por nuestra cuenta, hay una transmisión. La ley permite hacerla sin informarte ni pedir tu autorización si existe un contrato de transmisión con el contenido que exige el Decreto 1377 de 2013 (artículos 24 y 25). Aun así, te contamos quiénes son y te pedimos tu autorización.
- La ley prohíbe transferir datos a países sin nivel adecuado de protección, salvo excepciones como la autorización expresa del titular (Ley 1581 de 2012, artículo 26). Algunos servicios de inteligencia artificial, Cloudflare R2 y los servicios públicos de clima y de mapas pueden tratar datos en otros países: por eso el aviso que aceptas al reportar incluye tu autorización expresa para ese envío.

## Tus derechos

Según la Ley 1581 de 2012 (artículo 8), tienes derecho a:

- Conocer, actualizar y rectificar tus datos.
- Pedir prueba de la autorización que nos diste.
- Saber, si lo pides, cómo hemos usado tus datos.
- Presentar quejas ante la Superintendencia de Industria y Comercio por infracciones a la ley de protección de datos.
- Revocar tu autorización o pedir que suprimamos tus datos.
- Excluir tus fotos del entrenamiento, al reportar o después.
- Acceder gratis a tus datos.

Si pides suprimir tus datos, borramos o anonimizamos lo que no debamos conservar por una obligación legal. La huella de las fotos y la cadena de custodia se conservan para que el expediente siga siendo verificable: no incluyen tu nombre, tu correo, la ubicación ni la placa, solo un código interno de la cuenta que hizo cada paso.

## Cómo ejercer tus derechos

- **Área que atiende tus solicitudes:** Área de Protección de Datos Personales del Centro de Atención QTPillo, del Organismo de tránsito del piloto.
- **Canal:** datos.personales@qtpillo.com. También puedes usar los canales de «Atención a la ciudadanía».
- **Horario de atención:** Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos.
- **Quién puede pedir:** tú, tus causahabientes, tu representante o apoderado, o quien represente a una niña, un niño o un adolescente.
- **Cómo te identificas:** si usas una sesión anónima, no sabemos tu nombre. Indica el número de expediente y la fecha y la hora aproximadas del reporte. Si tienes una cuenta, escríbenos desde el correo de tu cuenta. Podemos pedirte más datos para confirmar que el reporte o la cuenta son tuyos antes de entregarte información o cambiar tus datos.
- **Tu cuenta:** en «Mi cuenta» puedes cambiar tu contraseña y cerrar la sesión. Para suprimir la cuenta, escríbenos desde su correo.

### Consultas

Sirven para conocer qué datos tenemos sobre ti y cómo los usamos (Ley 1581 de 2012, artículo 14).

- Te respondemos en máximo 10 días hábiles desde que recibimos la consulta.
- Si no podemos hacerlo en ese plazo, te explicamos por qué y te decimos cuándo responderemos. Esa fecha no puede superar 5 días hábiles después del primer plazo.

### Reclamos

Sirven para corregir, actualizar o suprimir datos, revocar la autorización o avisarnos que no estamos cumpliendo la ley (Ley 1581 de 2012, artículo 15).

- Incluye tu identificación, qué pasó, una dirección o correo para responderte y los documentos que quieras aportar.
- Si al reclamo le falta información, te lo pedimos dentro de los 5 días siguientes a recibirlo. Si pasan 2 meses sin que la envíes, entenderemos que desististe del reclamo.
- Si el reclamo no nos corresponde, lo enviamos a quien corresponda en máximo 2 días hábiles y te avisamos.
- Cuando el reclamo esté completo, marcamos tus datos con la leyenda «reclamo en trámite» en máximo 2 días hábiles y la mantenemos hasta resolverlo.
- Te respondemos en máximo 15 días hábiles, contados desde el día siguiente a la fecha en que lo recibimos. Si no podemos hacerlo en ese plazo, te explicamos por qué y te decimos cuándo responderemos. Esa fecha no puede superar 8 días hábiles después del primer plazo.

### Queja ante la Superintendencia de Industria y Comercio

Solo puedes presentar una queja ante la SIC después de hacer tu consulta o tu reclamo ante nosotros (Ley 1581 de 2012, artículo 16).

### Lo que guarda tu teléfono

En el Centro de privacidad puedes ver lo que QTPillo guarda en tu teléfono, descargar una copia y borrarlo.

## Cómo protegemos tus datos

- La información viaja cifrada entre tu teléfono y nuestros servicios.
- Tu contraseña se guarda protegida con un método que no se puede revertir. Cuando la cambias, cerramos tu sesión en los demás dispositivos y te avisamos por correo. También te avisamos si cambia el correo de tu cuenta.
- El código y el enlace de cada correo vencen en 1 hora y sirven una sola vez. Nadie de QTPillo te pedirá por correo, por teléfono ni por mensajes tu contraseña o esos códigos.
- Cada persona del equipo ve solo lo que su función exige, y la base de datos lo controla en cada consulta.
- Las fotos originales están en un almacenamiento privado. Quien revisa ve la versión difuminada. Entre las personas del equipo, solo la administración puede abrir una foto original: debe indicar el motivo y ese acceso queda registrado.
- La placa completa del vehículo reportado solo la ven quienes revisan y los sistemas de la autoridad con permiso expreso.
- La cadena de custodia no se puede alterar sin que se note, y las decisiones se firman digitalmente.
- Nadie puede decidir sobre un reporte que haya hecho.
- La aplicación bloquea contenido de sitios no autorizados.
- La detección del vehículo en la cámara funciona dentro de tu teléfono: el video de la cámara no se envía a ningún servidor.
- Si ocurre un incidente de seguridad que afecte tus datos, actuaremos según la ley y te informaremos cuando corresponda.

## Cuánto tiempo guardamos tus datos

- **Reportes en trámite:** mientras no exista una decisión final.
- **Fotos originales:** se borran 90 días después de la decisión final.
- **Expediente:** 365 días después de la decisión final borramos la descripción, la placa leída, el contexto del lugar y la hora y el motivo de la decisión; quitamos la marca y el modelo del teléfono de los datos de la captura y reducimos la ubicación del reporte a una zona de unos 100 metros. El reporte pasa a «Archivado».
- **Reportes «No verificable»:** lo mismo, 30 días después de quedar en ese estado. La foto original se borra a los 90 días, como las demás.
- **Datos sin borrado automático:** las versiones difuminadas y las miniaturas de las fotos, los datos técnicos que acompañan cada foto (fecha, ubicación exacta y marca y modelo del teléfono), los resultados del análisis automático, la huella del dispositivo y el vínculo del reporte con tu sesión o tu cuenta. Se conservan mientras funcione el piloto. El responsable informará en la versión definitiva de esta política cuándo se borran, salvo lo que la ley obligue a conservar.
- **Apodo del perfil**, si existe: se borra 30 días después del cierre de tu último reporte.
- **Dirección IP y agente de usuario** en los registros de auditoría: se anonimizan a los 90 días y se borran a los 365 días.
- **Copia para entrenar y mejorar el sistema:** mientras funcione el piloto. Cuando borramos los datos de un reporte por los plazos anteriores, retiramos también su copia; si excluyes tus fotos, retiramos las fotos y la placa.
- **Huellas de las fotos y cadena de custodia:** se conservan sin plazo para que el expediente siga siendo verificable. No incluyen tu nombre, tu correo, la ubicación ni la placa; solo un código interno de la cuenta que hizo cada paso.
- **Tu cuenta** (tu correo, tu contraseña protegida y las versiones que aceptaste): mientras mantengas la cuenta o hasta que pidas suprimirla.
- **Correos de tu cuenta:** el código y el enlace vencen en 1 hora. Resend conserva los registros de cada envío según sus propias reglas.
- **Medición anónima de uso:** 90 días, si la autorizas.
- **Texto que se lee con la voz de QTPillo:** no se guarda, y el audio tampoco. El servidor los usa solo mientras genera la voz.
- **En tu teléfono:** los reportes pendientes de tu sesión se guardan hasta que se envían o los descartas; los que ya no se pueden enviar se borran la próxima vez que abras QTPillo, pasados 7 días desde la foto; tus preferencias se guardan hasta que las borres.
- **Información que recibe la autoridad de tránsito para un proceso:** se conserva según sus propias reglas.

Si cambiamos estos plazos, publicaremos otra versión de esta política antes de aplicarlos.

## Cookies y almacenamiento en tu teléfono

- QTPillo no usa cookies: no las crea ni las lee. Para funcionar, guarda algunos datos en tu teléfono con el almacenamiento del navegador: tu sesión, la autorización aceptada, tu decisión sobre la medición anónima, los reportes pendientes, tus preferencias y una copia de la aplicación para abrir sin conexión.
- Los navegadores muestran las cookies y ese almacenamiento juntos, con nombres como «cookies y datos de sitios». Lo que aparece ahí de QTPillo es ese almacenamiento, no cookies.
- La aplicación se conecta con Supabase a través de Cloudflare, que protege sus servidores del tráfico automatizado. Cloudflare puede poner una cookie técnica llamada __cf_bm en el dominio de Supabase (supabase.co), no en el de QTPillo. Dura 30 minutos. QTPillo no la crea ni la lee.
- Lo necesario para que QTPillo funcione no requiere una autorización aparte. Lo opcional, como la medición anónima de uso, solo se activa si tú lo decides.
- En el Centro de privacidad ves cada dato guardado, para qué sirve y cuánto dura. También puedes descargar una copia y borrar tus preferencias o todo lo de QTPillo en este teléfono.
- Si borras todo, también se borran los reportes que aún no se han enviado.

## Medición anónima de uso

- Es opcional y está apagada hasta que la actives. No hay casillas marcadas de antemano.
- Si no eliges, no medimos: el silencio nunca equivale a una autorización (Decreto 1377 de 2013, artículo 7).
- Si tu navegador pide no ser rastreado mediante el Control Global de Privacidad (GPC), la medición queda apagada y no te preguntamos.
- Rechazar es tan fácil como aceptar, y puedes cambiar tu decisión cuando quieras en el Centro de privacidad. Desde ese momento dejamos de medir.
- Medimos qué pantallas visitas, qué pasos del reporte completas, errores, tiempos de carga, qué ajustes de accesibilidad usas, el resultado de las verificaciones de expedientes, el tipo de dispositivo y de pantalla y si usas QTPillo como aplicación instalada.
- Cada visita lleva un código al azar que cambia cada vez que abres QTPillo, así que una visita no se puede unir con otra. La medición viaja sin tu sesión ni tu cuenta, y no guardamos tu dirección IP con ella.
- Nunca medimos fotos, ubicación, placas, correo ni lo que escribes.
- Registramos como máximo 300 eventos por visita y 3 000 al día en total.
- Guardamos la medición 90 días. Tu decisión queda guardada en tu teléfono con su fecha.

## Niñas, niños y adolescentes

- QTPillo está pensado para personas mayores de edad y no verifica la edad de quien lo usa. Si eres menor de edad, usa QTPillo solo con la autorización y el acompañamiento de tu madre, tu padre o tu representante legal.
- La ley protege de forma especial los datos de niñas, niños y adolescentes. No te pedimos datos sobre ellos.
- Una foto tomada en la calle puede mostrar a una niña, un niño o un adolescente. Su rostro se oculta en la versión que se revisa, nadie usa la foto para identificarlo y la foto original se borra 90 días después de la decisión final.
- Si eres representante legal y crees que tratamos datos de un menor de forma indebida, escríbenos.

## Autoridad de protección de datos

La Superintendencia de Industria y Comercio (SIC) vigila el cumplimiento de la ley de protección de datos personales. Recuerda que primero debes hacer tu consulta o tu reclamo ante nosotros.

- [Superintendencia de Industria y Comercio](https://www.sic.gov.co/)
- [Protección de datos personales en la SIC](https://sedeelectronica.sic.gov.co/temas/proteccion-de-datos-personales)
- [Denuncias de habeas data y protección de datos personales](https://sedeelectronica.sic.gov.co/atencion-y-servicios-a-la-ciudadania/servicios/denuncias-de-habeas-data-y-proteccion-de-datos-personales)

## Vigencia y cambios

- Esta política rige desde el 1 de octubre de 2026. Versión 1.3.
- La base de datos de QTPillo estará vigente mientras funcione el piloto y, después, durante los plazos de conservación de esta política.
- Si hacemos un cambio sustancial, te lo comunicamos antes de aplicarlo (Decreto 1377 de 2013, artículo 13). Si el cambio afecta las finalidades, te pediremos que autorices otra vez.
- Normas: [Ley 1581 de 2012](https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=49981), [Decreto 1377 de 2013](https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=53646) y [Decreto 1074 de 2015](https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=76608).`,
};

/** SHA-256 (UTF-8, hexadecimal) de `DOCUMENTO.contenido`. */
export const HUELLA_SHA256 = 'f3d5af48fb391d56d3ac0c0859b51e73a60d717dc967f3fa55e0e70f7bb5fe21';
