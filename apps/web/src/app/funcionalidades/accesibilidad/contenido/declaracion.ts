import type { DocumentoLegal } from '../../../compartido/ui/documento-legal.logica';

/**
 * Declaración de accesibilidad de QTPillo (Resolución 1519 de 2020 del MinTIC, Anexo 1, como modelo). Su versión y la
 * huella SHA-256 de cada versión publicada están fijadas en `accesibilidad.component.spec.ts` (`PUBLICADAS`): un texto
 * nuevo exige una versión nueva con su huella, nunca reescribir una publicada.
 */
export const DECLARACION_ACCESIBILIDAD: DocumentoLegal = {
  id: 'declaracion-accesibilidad',
  titulo: 'Declaración de accesibilidad de QTPillo',
  version: '1.2',
  vigenteDesde: '2026-09-29',
  esencial: [
    'Queremos que cualquier persona pueda usar QTPillo, con o sin discapacidad.',
    'Tomamos como referencia el nivel AA de las Pautas de Accesibilidad para el Contenido Web (WCAG) 2.1 y apuntamos al nivel AA de la versión 2.2.',
    'QTPillo cumple de forma parcial: algunas partes todavía no cumplen del todo o no las hemos evaluado por completo.',
    'Puedes cambiar el tamaño del texto, el contraste, el espaciado y el movimiento, subrayar los enlaces, activar la lectura fácil y escuchar la página o el texto que selecciones, con la voz de tu dispositivo o con la de QTPillo.',
    'Si encuentras una barrera, escríbenos. Te respondemos en máximo 15 días hábiles.',
  ],
  contenido: `## Nuestro compromiso

QTPillo se usa en la calle, con una mano, a pleno sol o de noche. Por eso la accesibilidad hace parte del diseño desde el inicio. Queremos que puedas reportar, seguir tus reportes y verificar un expediente con lector de pantalla, con teclado, con letra grande o aunque no distingas bien los colores.

## Normas que tomamos como referencia

- **Ley 1346 de 2009**, que aprueba la Convención sobre los Derechos de las Personas con Discapacidad: accesibilidad a las tecnologías de la información y las comunicaciones (artículo 9) y acceso a la información (artículo 21).
- **Ley 1618 de 2013**, artículo 16: derecho a la información y a las comunicaciones de las personas con discapacidad.
- **Ley 1680 de 2013**: acceso autónomo a la información y a las tecnologías de la información y las comunicaciones para personas ciegas y con baja visión.
- **Ley 1712 de 2014**, artículo 8: criterio diferencial de accesibilidad.
- **Resolución 1519 de 2020 del Ministerio de Tecnologías de la Información y las Comunicaciones (MinTIC)**, Anexo 1: exige el nivel AA de las WCAG 2.1 a los sujetos obligados desde el 1 de enero de 2022.

QTPillo es un piloto y no es una entidad pública. Aplicamos estas normas como referencia y como buena práctica.

## Estándar que buscamos

- **Requisito de referencia:** WCAG 2.1, nivel AA.
- **Meta:** WCAG 2.2, nivel AA. Puedes consultar las pautas en el sitio del W3C: [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Estado de cumplimiento

- **QTPillo es parcialmente conforme con las WCAG 2.1, nivel AA.** Esto quiere decir que algunas partes todavía no cumplen del todo o no las hemos evaluado por completo.
- La evaluación es una autoevaluación del equipo del piloto con pruebas automáticas.
- Todavía no hemos hecho una auditoría externa ni pruebas con personas usuarias con discapacidad.
- Esta declaración cubre el portal ciudadano: la portada, el reporte, «Mis reportes», «Mi cuenta», el ingreso, la creación de la cuenta, la recuperación de la contraseña, la verificación pública y las páginas informativas. El área de revisión del personal sigue las mismas pautas y tiene los mismos ajustes de accesibilidad, pero tiene limitaciones propias.

## Qué comprobamos y cómo

- **Pruebas automáticas** con la herramienta axe en las pantallas principales del portal, en tema claro, tema oscuro y contraste alto. Una prueba falla si encuentra un problema serio o crítico.
- **Contraste medido** para cada par de colores: al menos 4,5 a 1 para el texto en los temas claro y oscuro, y al menos 7 a 1 en contraste alto.
- **Teclado:** las pruebas automáticas comprueban que el foco siempre se vea y que los controles principales respondan al teclado.
- **Tamaño de los controles:** en el celular, los botones y controles miden al menos 44 por 44 píxeles, salvo los enlaces dentro de un párrafo. El botón para tomar la foto mide 72 píxeles.
- **Movimiento reducido:** si tu dispositivo pide reducir el movimiento, quitamos las animaciones.
- **Texto:** en el celular, el texto de lectura y el de los formularios miden al menos 16 píxeles. Algunas etiquetas son más pequeñas; puedes agrandarlas con el ajuste de tamaño del texto.
- **Idioma:** las páginas declaran el español de Colombia, para que los lectores de pantalla pronuncien bien.
- **Color:** el color nunca es la única forma de dar información. Cada estado tiene su texto.
- **Mensajes:** los errores y los cambios importantes se anuncian a los lectores de pantalla.
- **Formularios de la cuenta:** cada campo tiene una etiqueta visible, cada error queda unido a su campo y en cada paso el foco va a su título. Puedes pegar el correo, la contraseña y el código, usar el gestor de contraseñas de tu navegador, mostrar u ocultar la contraseña y saber si está activado Bloq Mayús. No te pedimos escribir la contraseña dos veces para confirmarla, y en los pasos siguientes tu correo aparece ya escrito. Así atendemos los criterios 3.3.7 (entrada redundante) y 3.3.8 (autenticación accesible, mínima) de las WCAG 2.2.
- **Gráficas:** las gráficas tienen un texto o una tabla con los mismos datos.

## Ajustes disponibles en QTPillo

Abre los ajustes con el botón de accesibilidad de la parte superior, desde el menú «Más», desde el pie de página o en esta misma página. En el área de revisión del personal, el mismo botón está en la parte superior. Los ajustes se guardan en tu dispositivo, no en nuestros servidores.

- **Tamaño del texto:** normal, grande, muy grande o máximo.
- **Contraste alto:** más diferencia entre el texto y el fondo, enlaces subrayados y bordes más gruesos, en tema claro y en tema oscuro.
- **Espaciado de lectura:** más espacio entre líneas, palabras y letras.
- **Subrayar enlaces:** todos los enlaces se ven subrayados.
- **Reducir movimiento:** quita las animaciones aunque tu dispositivo no lo pida.
- **Lectura fácil:** los documentos se abren por su resumen «Lo esencial» y «Cómo funciona» muestra su versión breve.
- **Escuchar la página:** QTPillo lee en voz alta todo el texto de la página, en orden. Puedes pausar, continuar, ir a la parte anterior o a la siguiente, detener y cambiar la velocidad. Si no hay ninguna voz disponible, te lo decimos y te sugerimos TalkBack o VoiceOver.
- **Voz «La de tu dispositivo»:** usa las voces instaladas en tu dispositivo. El texto no sale de tu equipo.
- **Voz «La de QTPillo»:** nuestro servidor convierte el texto en voz en el momento y te envía el audio. No guardamos ni el texto ni el audio. Necesita conexión a internet.
- **Voz «Automática»,** la opción inicial: usa la voz de tu dispositivo cuando tiene una voz en español que funciona bien y, si no, la de QTPillo. Si una de las dos falla, sigue con la otra. Cuando te lee la voz de QTPillo, el texto va a nuestro servidor; si no quieres que salga de tu equipo, elige «La de tu dispositivo».
- **Leer lo que selecciones:** si activas esta opción, QTPillo lee en voz alta el texto que selecciones con el dedo, el ratón o el teclado. No lee lo que escribes en los campos de un formulario.
- **Tema claro u oscuro.**

## Otras ayudas en QTPillo

- El «Mapa del sitio» reúne todas las páginas públicas de QTPillo.
- «Cómo funciona» explica el aplicativo en lectura fácil.

## Cómo usar la captura con lector de pantalla o teclado

La zona de la foto es un botón. Su nombre te dice qué hacer y cuántos vehículos detectó la cámara.

- **Con teclado:** pon el foco en la zona de la foto. Intro o la barra espaciadora recorren los vehículos detectados, de izquierda a derecha. Al marcar uno, se anuncia «Vehículo marcado» con el tipo de vehículo, y el teléfono vibra si puede.
- **Sin vehículos detectados:** Intro pone una marca en el centro de la imagen y se anuncia «Punto marcado». Las flechas mueven la marca.
- **Para quitar la marca:** pulsa Escape. Se anuncia «Marca quitada».
- **Con TalkBack (Android) o VoiceOver (iPhone):** desliza hasta la zona de la foto y toca dos veces para activarla. Después escucharás si quedó marcado un vehículo o un punto.
- **Para tomar la foto:** el botón «Tomar foto» se activa cuando la cámara y tu ubicación están listas y hay un vehículo o un punto marcado. Un contador anuncia cuántas fotos llevas, hasta 3.
- **Si la detección asistida no está disponible,** QTPillo lo indica con el texto «Selección manual» y puedes marcar el punto tú mismo.

## Limitaciones conocidas

- **Encuadrar la foto:** tomar la foto exige apuntar la cámara al vehículo. La detección asistida ayuda, pero una persona ciega puede necesitar apoyo para encuadrar.
- **Lengua de Señas Colombiana:** no tenemos contenidos en Lengua de Señas Colombiana. Puedes usar el servicio Signos en Red del MinTIC.
- **Lectura fácil:** «Cómo funciona» sigue pautas de lectura fácil y cada documento empieza con «Lo esencial». Todavía no los validamos con personas usuarias. Los demás textos están en lenguaje claro.
- **Escuchar la página:** la voz de tu dispositivo depende de las voces que tenga instaladas. La voz de QTPillo necesita conexión a internet.
- **Revisión con lectores de pantalla:** todavía no hemos revisado a mano QTPillo con TalkBack ni con VoiceOver.
- **Lector de códigos QR:** necesita la cámara. Puedes escribir el número de expediente en su lugar.
- **Correos de la cuenta:** están en español y en formato simple, con el código y el enlace también escritos como texto. El código y el enlace vencen en 1 hora: si no alcanzas a usarlos, pide otro. Durante el piloto, el cupo de envíos es limitado y un correo puede tardar.
- **PDF de la verificación:** el archivo que guardas desde la página de verificación lo genera tu navegador y puede no ser accesible.
- **Área de revisión del personal:** el mapa de calor tiene una tabla alternativa, pero el mapa no es accesible por completo.

## Cómo reportar una barrera

- Escribe a accesibilidad@qtpillo.com o usa los canales de «Atención a la ciudadanía».
- Cuéntanos en qué página estabas, qué intentabas hacer, qué pasó, qué dispositivo y navegador usas y, si usas alguna, qué tecnología de apoyo.
- Te respondemos en máximo 15 días hábiles (Ley 1755 de 2015, artículo 14). Si necesitamos más tiempo, te avisamos antes de que venza el plazo y te decimos cuándo responderemos.
- Si la barrera te impide hacer algo, te orientamos para hacerlo por otro medio.

## Servicios del Estado que te pueden ayudar

- **Signos en Red (MinTIC):** servicio gratuito de interpretación en Lengua de Señas Colombiana. Teléfono: 601 665 1304. [Noticia del MinTIC sobre Signos en Red](https://mintic.gov.co/portal/inicio/Sala-de-prensa/Noticias/405731:Signos-en-Red-ya-presta-sus-servicios-a-la-comunidad-sorda-de-Colombia)
- **ConVerTIC (MinTIC):** descarga gratuita del lector de pantalla JAWS y del magnificador de pantalla ZoomText. [ConVerTIC](https://www.convertic.gov.co/)

## Preparación y revisión

- Preparamos esta declaración el 27 de septiembre de 2026, con una autoevaluación, y la actualizamos el 29 de septiembre de 2026.
- La revisaremos a más tardar el 27 de marzo de 2027, o antes si cambia una función importante.
- Seguimos la guía del W3C para declaraciones de accesibilidad: [Guía del W3C](https://www.w3.org/WAI/planning/statements/)`,
};
