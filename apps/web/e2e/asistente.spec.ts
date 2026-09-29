import { expect as expectBase, test, type Page } from '@playwright/test';

import {
  API_URL,
  CON_CATALOGOS,
  LUNES_0800,
  MOTOR_GUIA,
  PLACA_EN_CLARO,
  declarada,
  error,
  esperarReposo,
  fijarRetencion,
  fin,
  flujo,
  herramientas,
  instalarRetencion,
  interceptarSupabase,
  leerAlmacenamiento,
  simularAsistente,
  texto,
  vigilarRed,
} from './fixtures/asistente-sse';
import { sembrarDecisionPrivacidad, violacionesTresModos } from './fixtures/portal-ciudadano';
import { SUPERFICIE } from './fixtures/superficie';

/**
 * Asistente conversacional (reto1-asistente-innti) contra el build servido: lanzador, panel, respuesta en streaming,
 * herramientas en el dispositivo, errores, cierre, visibilidad y accesibilidad. Corre en el gate de producción
 * (`pnpm --filter web e2e:produccion`) con `PUBLIC_API_URL` definida; la API, Supabase y Realtime se atienden con
 * `page.route` (fixtures/asistente-sse.ts): ninguna petición sale de la máquina, ningún dato es real y no hay inicios
 * de sesión.
 *
 * Cubre: AC-01.1 y AC-01.3 (lanzador, sin red hasta enviar), AC-02.1 a AC-02.3 (visibilidad, impresión, conversación al
 * volver), AC-03.1 y AC-03.2 (Esc, foco, trampa de foco en móvil, axe en tres modos), AC-04.2 (Detener), AC-05.1 y
 * AC-05.2 (enlaces y fichas «Ir a …»), AC-07.4 y AC-08.1 (pico y placa en el dispositivo: la placa nunca sale), AC-08.2
 * y AC-17.2 (nada guardado; recargar borra la conversación), AC-13 (guía sin IA), AC-14 (corte a mitad), AC-15.1 (429) y
 * AC-16.1 (avisos de IA y de privacidad).
 *
 * Proyectos: escritorio a 1280×800 (panel no modal) y móvil a 390×844 (pantalla completa, modal, foco atrapado).
 */

const expect = expectBase.configure({ timeout: 20_000 });
const ESCRITORIO = { width: 1280, height: 800 };
const MOVIL = { width: 390, height: 844 };
const CIUDADANA = SUPERFICIE !== 'backoffice';
const HOST_API = API_URL ? new URL(API_URL).hostname : '';
const PREGUNTA_PLACA = '¿Mi placa ABC123 tiene pico y placa hoy en Medellín?';
/** La placa de moto de AC-08.1 en cualquiera de sus formas (`ABC12D`, `ABC-12D`, `ABC 12D`). */
const MOTO_EN_CLARO = /ABC[\s-]?12D/i;

test.use({ serviceWorkers: 'block', colorScheme: 'light' });
test.describe.configure({ timeout: 90_000 });

/** Viewport del proyecto y decisión de privacidad sembrada (la franja no es objeto de estas pruebas). */
async function preparar(page: Page, isMobile: boolean): Promise<void> {
  await page.setViewportSize(isMobile ? MOVIL : ESCRITORIO);
  await sembrarDecisionPrivacidad(page);
}

/** Abre el panel desde el lanzador (que llega con `@defer (on idle)`). */
async function abrirPanel(page: Page): Promise<void> {
  const lanzador = page.getByTestId('btn-asistente');
  await expect(lanzador).toBeVisible();
  await lanzador.click();
  await expect(page.getByTestId('asistente-panel')).toBeVisible();
}

/** Última respuesta del asistente en la conversación. */
const ultimaRespuesta = (page: Page) => page.getByTestId('asistente-mensaje-asistente').last();

test.describe('asistente en la interfaz ciudadana', () => {
  test.skip(() => !API_URL, 'El build no define PUBLIC_API_URL: el asistente no existe');
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene interfaz ciudadana');

  test('AC-01.3: cargar / y abrir el panel no llaman a la API; el panel llega con import() al primer clic; al enviar, un solo POST text/event-stream', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    const red = vigilarRed(page);
    await interceptarSupabase(page);
    const registro = await simularAsistente(page, [flujo(texto('Hola. Te ayudo con tus reportes.'), fin())]);

    await page.goto('/', { waitUntil: 'load' });
    const lanzador = page.getByTestId('btn-asistente');
    await expect(lanzador).toBeVisible();
    await page.waitForLoadState('networkidle');
    await esperarReposo(page);
    expect(red.asistente, 'peticiones al asistente al cargar /').toEqual([]);

    const scriptsAntes = red.scripts.length;
    await lanzador.click();
    await expect(page.getByTestId('asistente-bienvenida')).toBeVisible();
    await esperarReposo(page);
    expect(red.scripts.length, 'el panel llega en un chunk diferido al primer clic').toBeGreaterThan(scriptsAntes);
    expect(red.asistente, 'peticiones al asistente al abrir el panel').toEqual([]);
    expect(red.hosts.has(HOST_API), 'la API no se contacta antes de enviar').toBe(false);
    expect([...red.hosts].filter((h) => !/(^|\.)supabase\.co$/.test(h)), 'hosts externos antes de enviar').toEqual([]);

    await page.getByTestId('asistente-sugerencia-0').click();
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    expect(red.asistente.filter((r) => r.startsWith('POST'))).toEqual(['POST /v1/asistente/respuestas']);
    expect(registro.accept).toEqual([expect.stringContaining('text/event-stream')]);
    expect([...red.hosts].filter((h) => h !== HOST_API && !/(^|\.)supabase\.co$/.test(h)), 'hosts externos tras enviar').toEqual([]);
  });

  test('AC-01.1, AC-16.1, AC-05.1, AC-05.2: lanzador → sugerencia → respuesta por fragmentos → completa → «Ir a …» navega (en móvil cierra el panel)', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    const registro = await simularAsistente(page, [
      flujo(
        texto('Para reportar, abre **Reportar** '),
        texto('y toma la foto en vivo. Mira [cómo funciona](/como-funciona) o [esta página](https://evil.test).'),
        fin({
          enlaces: [{ ruta: '/como-funciona', etiqueta: 'Cómo funciona' }],
          sugerencias: ['¿Qué pasa después de enviar mi reporte?'],
          fuentes: [{ id: 'guia.pasos', titulo: 'Pasos para reportar' }],
        }),
      ),
    ]);

    await page.goto('/');
    const lanzador = page.getByTestId('btn-asistente');
    await expect(lanzador).toBeVisible();
    await expect(lanzador).toHaveAttribute('aria-label', 'Abrir el asistente');
    await expect(lanzador).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(lanzador).toHaveAttribute('aria-expanded', 'false');
    await expect(lanzador).toHaveAttribute('aria-controls', 'qx-panel-asistente');
    const caja = await lanzador.boundingBox();
    expect(Math.min(caja?.width ?? 0, caja?.height ?? 0), 'objetivo táctil del lanzador').toBeGreaterThanOrEqual(44);

    await lanzador.click();
    const panel = page.getByTestId('asistente-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('role', 'dialog');
    await expect(panel).toHaveAttribute('id', 'qx-panel-asistente');
    await expect(panel).toHaveAttribute('aria-labelledby', 'qx-asistente-titulo');
    await expect(panel).toHaveAttribute('aria-modal', isMobile ? 'true' : 'false');
    await expect(page.getByTestId('asistente-titulo')).toHaveText('Asistente QTPillo');
    await expect(lanzador).toHaveAttribute('aria-expanded', 'true');
    // En escritorio el foco va al campo; en móvil, al título (el teclado no tapa la bienvenida).
    await expect(page.getByTestId(isMobile ? 'asistente-titulo' : 'asistente-entrada')).toBeFocused();

    // AC-16.1: aviso de IA y de privacidad antes del primer envío.
    await expect(page.getByTestId('asistente-aviso-ia')).toHaveText('Con inteligencia artificial de Innti. Puede equivocarse.');
    const bienvenida = page.getByTestId('asistente-bienvenida');
    await expect(bienvenida).toContainText('Tu pregunta pasa por el servicio de inteligencia artificial de Quipux (Innti) para responderte.');
    await expect(bienvenida).toContainText('Puedo equivocarme: confirma lo importante en las páginas de QTPillo.');
    await expect(bienvenida).toContainText('QTPillo no guarda la conversación.');
    await expect(page.getByTestId('asistente-privacidad')).toContainText('Tu pregunta pasa por la inteligencia artificial de Quipux (Innti).');
    await expect(page.getByTestId('asistente-privacidad')).toContainText(
      'No escribas datos personales. Ocultamos placas, correos, teléfonos y documentos antes de enviar.',
    );
    await expect(page.getByTestId('asistente-politica')).toHaveAttribute('href', '/privacidad/politica');

    const sugerencia = (await page.getByTestId('asistente-sugerencia-0').innerText()).trim();
    await page.getByTestId('asistente-sugerencia-0').click();
    await expect(page.getByTestId('asistente-mensaje-persona')).toContainText(sugerencia);
    const respuesta = ultimaRespuesta(page);
    await expect(respuesta).toHaveAttribute('data-estado', 'completa');
    await expect(page.getByTestId('asistente-bienvenida')).toHaveCount(0);

    // Los dos fragmentos forman un solo texto; la URL externa queda como texto plano (AC-05.1).
    const cuerpo = respuesta.getByTestId('asistente-respuesta-texto');
    await expect(cuerpo).toContainText('Para reportar, abre Reportar y toma la foto en vivo.');
    await expect(cuerpo).toContainText('esta página');
    const hrefs = await cuerpo.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    expect(hrefs).toEqual(['/como-funciona']);
    await expect(respuesta.getByTestId('asistente-fuentes')).toHaveText('Según: Pasos para reportar');
    await expect(respuesta.getByTestId('btn-asistente-escuchar')).toBeVisible();
    await expect(respuesta.getByTestId('btn-asistente-copiar')).toBeVisible();
    await expect(respuesta.getByTestId('asistente-seguimiento-0')).toHaveText('¿Qué pasa después de enviar mi reporte?');

    expect(registro.consultas).toHaveLength(1);
    expect(registro.consultas[0]?.mensajes).toEqual([{ rol: 'usuario', texto: sugerencia }]);
    expect(registro.consultas[0]?.contexto).toMatchObject({ superficie: SUPERFICIE, ruta: '/' });
    expect(registro.consultas[0]?.contexto.herramientas).toContain('consultar_pico_y_placa');

    // AC-05.2: la ficha navega con el router; en móvil el panel se cierra para ver la página.
    const ficha = respuesta.getByTestId('asistente-enlace');
    await expect(ficha).toHaveText(/Ir a Cómo funciona/);
    await ficha.click();
    await page.waitForURL((url) => url.pathname === '/como-funciona');
    if (isMobile) {
      await expect(page.getByTestId('asistente-panel')).toHaveCount(0);
      await expect(lanzador).toHaveAttribute('aria-expanded', 'false');
    } else {
      await expect(page.getByTestId('asistente-panel')).toBeVisible();
      await expect(page.getByTestId('asistente-mensaje-persona')).toHaveCount(1);
    }
  });

  test('AC-08.1, AC-07.4, AC-08.2, AC-17.2: con la placa ABC123 la herramienta de pico y placa corre en el dispositivo y ningún cuerpo enviado lleva la placa', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await page.clock.setFixedTime(LUNES_0800);
    let liberarCatalogo = (): void => undefined;
    const retenido = new Promise<void>((resolver) => (liberarCatalogo = resolver));
    const supabase = await interceptarSupabase(page, { retenerCatalogo: retenido });
    const registro = await simularAsistente(page, [
      flujo(
        herramientas({ id: 'call_1', nombre: 'consultar_pico_y_placa', argumentos: { ciudad: 'Medellín', placa: '[PLACA_1]' } }),
        fin({ motivo: 'herramientas' }),
      ),
      flujo(
        texto('Hoy, lunes, tu carro tiene pico y placa en Medellín de 5:00 a. m. a 8:00 p. m.'),
        fin({ enlaces: [{ ruta: '/infracciones/pico-y-placa', etiqueta: 'Pico y placa' }], fuentes: [{ id: 'infracciones.pico-placa', titulo: 'Pico y placa' }] }),
      ),
      flujo(texto('Da igual cómo la escribas: la consulta es la misma.'), fin()),
      flujo(texto('Para la moto la consulta también se calcula en tu teléfono.'), fin()),
    ]);

    await page.goto('/');
    await abrirPanel(page);
    const entrada = page.getByTestId('asistente-entrada');
    await entrada.fill(PREGUNTA_PLACA);
    await entrada.press('Enter');

    // En pantalla la persona ve su texto; lo que viaja lleva el marcador.
    await expect(page.getByTestId('asistente-mensaje-persona').first()).toContainText(PREGUNTA_PLACA);
    await expect(page.getByTestId('asistente-nota-privacidad').first()).toHaveText('Enviamos tu mensaje sin tu placa.');
    const respuesta = ultimaRespuesta(page);
    if (CON_CATALOGOS) {
      // AC-07.4: mientras la herramienta lee el catálogo (retenido), el indicador lo dice.
      await expect(respuesta).toHaveAttribute('data-estado', 'herramienta');
      await expect(respuesta.getByTestId('asistente-herramienta')).toHaveText('Calculando pico y placa en tu teléfono. Tu placa no sale de él.');
    }
    liberarCatalogo();
    await expect(respuesta).toHaveAttribute('data-estado', 'completa');
    await expect(respuesta.getByTestId('asistente-respuesta-texto')).toContainText('tu carro tiene pico y placa en Medellín');
    expect(registro.consultas).toHaveLength(2);

    const [primera, segunda] = registro.consultas;
    expect(primera?.mensajes).toEqual([{ rol: 'usuario', texto: '¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?' }]);
    expect(segunda?.mensajes.slice(0, 2)).toEqual([
      { rol: 'usuario', texto: '¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?' },
      { rol: 'asistente', texto: '', llamadas: [{ id: 'call_1', nombre: 'consultar_pico_y_placa', argumentos: { ciudad: 'Medellín', placa: '[PLACA_1]' } }] },
    ]);
    const resultado = segunda?.mensajes[2];
    expect(resultado).toMatchObject({ rol: 'herramienta', llamada_id: 'call_1', nombre: 'consultar_pico_y_placa' });
    if (CON_CATALOGOS) {
      expect(supabase.catalogo.sort()).toEqual(['ciudades', 'dias_no_habiles', 'reglas_pico_placa']);
      expect(resultado).toMatchObject({
        resultado: {
          disponible: true,
          ciudad_reconocida: true,
          ciudad: 'Medellín',
          consulta: 'placa',
          placa: '[PLACA_1]',
          fecha: '2026-09-14',
          dia: 'lunes',
          hora_consultada: '08:00',
          motivo: 'aplica',
          restringido_ese_dia: true,
          digito: 3,
          digitos_restringidos: [3, 4],
          franja: { inicio: '05:00', fin: '20:00' },
          verificado: false,
        },
      });
    } else {
      // Build sin Supabase: la herramienta responde que no hay catálogo, sin leer nada.
      expect(resultado).toMatchObject({ resultado: { disponible: false, motivo: 'catalogo_no_disponible' } });
    }

    // Las otras dos formas de la misma placa reciben el mismo marcador.
    await entrada.fill('Y si la escribo como ABC-123 o ABC 123, ¿cambia algo?');
    await entrada.press('Enter');
    await expect(page.getByTestId('asistente-mensaje-asistente')).toHaveCount(2);
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    expect(registro.consultas).toHaveLength(3);
    expect(registro.consultas[2]?.mensajes.at(-1)).toEqual({ rol: 'usuario', texto: 'Y si la escribo como [PLACA_1] o [PLACA_1], ¿cambia algo?' });

    // A-01: una placa de moto con guion también se oculta y recibe su propio marcador.
    await entrada.fill('¿Y la moto ABC-12D?');
    await entrada.press('Enter');
    await expect(page.getByTestId('asistente-mensaje-asistente')).toHaveCount(3);
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    expect(registro.consultas[3]?.mensajes.at(-1)).toEqual({ rol: 'usuario', texto: '¿Y la moto [PLACA_2]?' });

    // AC-08.1: ningún cuerpo que salió por la red contiene la placa en ninguna de sus formas.
    expect(registro.cuerpos).toHaveLength(4);
    for (const [i, cuerpo] of registro.cuerpos.entries()) {
      expect(cuerpo, `cuerpo ${i + 1} sin la placa`).not.toMatch(PLACA_EN_CLARO);
      expect(cuerpo, `cuerpo ${i + 1} sin la placa de moto`).not.toMatch(MOTO_EN_CLARO);
    }

    // AC-08.2: solo claves y bases del registro de almacenamiento, y en ninguna (ni en la URL) algo de la conversación.
    const almacenamiento = await leerAlmacenamiento(page);
    const fueraDelRegistro = [
      ...almacenamiento.localStorage.filter((e) => !declarada('localStorage', e.clave)).map((e) => `localStorage ${e.clave}`),
      ...almacenamiento.sessionStorage.filter((e) => !declarada('sessionStorage', e.clave)).map((e) => `sessionStorage ${e.clave}`),
      ...almacenamiento.indexedDB.filter((b) => !declarada('indexedDB', b.nombre)).map((b) => `indexedDB ${b.nombre}`),
    ];
    expect(fueraDelRegistro, 'almacenamiento fuera de registro-almacenamiento.json').toEqual([]);
    const volcado = [
      ...almacenamiento.localStorage.map((e) => `${e.clave}=${e.valor}`),
      ...almacenamiento.sessionStorage.map((e) => `${e.clave}=${e.valor}`),
      ...almacenamiento.indexedDB.map((b) => `${b.nombre}=${b.contenido}`),
      page.url(),
    ].join('\n');
    expect(volcado).not.toMatch(PLACA_EN_CLARO);
    expect(volcado).not.toMatch(MOTO_EN_CLARO);
    expect(volcado).not.toContain('PLACA_');
    expect(volcado).not.toContain('pico y placa hoy');
    expect(volcado).not.toContain('tu carro tiene pico y placa');

    // AC-17.2: recargar borra la conversación.
    await page.reload();
    await abrirPanel(page);
    await expect(page.getByTestId('asistente-bienvenida')).toBeVisible();
    await expect(page.getByTestId('asistente-mensaje-persona')).toHaveCount(0);
  });

  test('AC-04.2: «Detener» conserva lo recibido (detenida) y «Intentar de nuevo» repite la misma pregunta hasta completar', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await instalarRetencion(page);
    await interceptarSupabase(page);
    const registro = await simularAsistente(page, [
      flujo(texto('Primera parte de la respuesta. '), texto('Segunda parte.'), fin()),
      flujo(texto('Respuesta completa tras intentar de nuevo.'), fin()),
    ]);

    await page.goto('/');
    await abrirPanel(page);
    await fijarRetencion(page, 1);
    await page.getByTestId('asistente-sugerencia-0').click();

    const respuesta = ultimaRespuesta(page);
    await expect(respuesta).toHaveAttribute('data-estado', 'transmitiendo');
    await expect(respuesta.getByTestId('asistente-respuesta-texto')).toContainText('Primera parte de la respuesta.');
    await expect(page.getByTestId('asistente-conversacion')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('btn-asistente-enviar')).toHaveCount(0);

    await page.getByTestId('btn-asistente-detener').click();
    await expect(respuesta).toHaveAttribute('data-estado', 'detenida');
    await expect(respuesta.getByTestId('asistente-detenida')).toHaveText('Detuviste esta respuesta.');
    await expect(respuesta.getByTestId('asistente-respuesta-texto')).toContainText('Primera parte de la respuesta.');
    await expect(respuesta.getByTestId('asistente-respuesta-texto')).not.toContainText('Segunda parte');
    await expect(page.getByTestId('asistente-conversacion')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByTestId('btn-asistente-detener')).toHaveCount(0);
    await expect(page.getByTestId('btn-asistente-enviar')).toBeVisible();

    await fijarRetencion(page, 0);
    await respuesta.getByTestId('btn-asistente-reintentar').click();
    await expect(page.getByTestId('asistente-mensaje-asistente')).toHaveCount(1);
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    await expect(ultimaRespuesta(page).getByTestId('asistente-respuesta-texto')).toHaveText('Respuesta completa tras intentar de nuevo.');
    expect(registro.consultas).toHaveLength(2);
    expect(registro.consultas[1]?.mensajes, 'el reintento repite la pregunta sin la respuesta detenida').toEqual(registro.consultas[0]?.mensajes);
  });

  test('AC-15.1: 429 limite_asistente con Retry-After → «Hiciste muchas preguntas seguidas…» con los segundos y sin reintentar', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    const registro = await simularAsistente(page, [{ tipo: 'problema', status: 429, code: 'limite_asistente', retryAfter: 42 }]);

    await page.goto('/');
    await abrirPanel(page);
    await page.getByTestId('asistente-sugerencia-0').click();

    const respuesta = ultimaRespuesta(page);
    await expect(respuesta).toHaveAttribute('data-estado', 'error');
    const aviso = respuesta.getByTestId('asistente-error');
    await expect(aviso).toContainText('Hiciste muchas preguntas seguidas. Intenta de nuevo en 42 segundos.');
    await expect(aviso).toContainText('Código ASI-LIMITE');
    await expect(respuesta.getByTestId('btn-asistente-reintentar')).toHaveCount(0);
    await expect(page.getByTestId('asistente-conversacion')).toHaveAttribute('aria-busy', 'false');
    expect(registro.cuerpos).toHaveLength(1);
  });

  test('AS-R14: el evento error motor_interrumpido conserva el texto recibido y «Intentar de nuevo» completa la respuesta', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    const registro = await simularAsistente(page, [
      flujo(texto('Esto alcanzó a llegar. '), error('motor_interrumpido')),
      flujo(texto('Ahora sí, la respuesta completa.'), fin()),
    ]);

    await page.goto('/');
    await abrirPanel(page);
    await page.getByTestId('asistente-sugerencia-0').click();

    const respuesta = ultimaRespuesta(page);
    await expect(respuesta).toHaveAttribute('data-estado', 'error');
    await expect(respuesta.getByTestId('asistente-respuesta-texto')).toContainText('Esto alcanzó a llegar.');
    await expect(respuesta.getByTestId('asistente-error')).toContainText('La respuesta se cortó. Conservamos lo que alcanzó a llegar; puedes intentar de nuevo.');
    await expect(respuesta.getByTestId('asistente-error')).toContainText('Código ASI-CORTE');

    await respuesta.getByTestId('btn-asistente-reintentar').click();
    await expect(page.getByTestId('asistente-mensaje-asistente')).toHaveCount(1);
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    await expect(ultimaRespuesta(page).getByTestId('asistente-respuesta-texto')).toHaveText('Ahora sí, la respuesta completa.');
    expect(registro.consultas).toHaveLength(2);
    expect(registro.consultas[1]?.mensajes, 'el reintento repite la pregunta sin el texto cortado').toEqual(registro.consultas[0]?.mensajes);
  });

  test('AS-R13: motor.degradado → «Respuesta de la guía, sin IA» con la respuesta completa', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    await simularAsistente(page, [
      flujo(
        texto('Según la guía: toma la foto en vivo, marca la infracción y envía el reporte.'),
        fin({
          motivo: 'degradado',
          motor: MOTOR_GUIA,
          enlaces: [{ ruta: '/como-funciona', etiqueta: 'Cómo funciona' }],
          fuentes: [{ id: 'guia.pasos', titulo: 'Pasos para reportar' }],
        }),
      ),
    ]);

    await page.goto('/');
    await abrirPanel(page);
    await page.getByTestId('asistente-sugerencia-0').click();

    const respuesta = ultimaRespuesta(page);
    await expect(respuesta).toHaveAttribute('data-estado', 'completa');
    await expect(respuesta.getByTestId('asistente-guia-sin-ia')).toHaveText('Respuesta de la guía, sin IA');
    await expect(respuesta.getByTestId('asistente-respuesta-texto')).toContainText('toma la foto en vivo');
    await expect(respuesta.getByTestId('asistente-enlace')).toHaveText(/Ir a Cómo funciona/);
  });

  test('AC-03.1: Esc y «Cerrar» cierran el panel y devuelven el foco al lanzador; en móvil Tab no sale del panel', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    await page.goto('/');
    const lanzador = page.getByTestId('btn-asistente');

    await abrirPanel(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('asistente-panel')).toHaveCount(0);
    await expect(lanzador).toBeFocused();
    await expect(lanzador).toHaveAttribute('aria-expanded', 'false');
    await expect(lanzador).toHaveAttribute('aria-label', 'Abrir el asistente');

    await abrirPanel(page);
    await page.getByTestId('btn-asistente-cerrar').click();
    await expect(page.getByTestId('asistente-panel')).toHaveCount(0);
    await expect(lanzador).toBeFocused();

    if (isMobile) {
      await abrirPanel(page);
      await expect(page.getByTestId('asistente-panel')).toHaveAttribute('aria-modal', 'true');
      const fuera: string[] = [];
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press('Tab');
        const dentro = await page.evaluate(() => {
          const activo = document.activeElement;
          return activo?.closest('[data-testid="asistente-panel"]') ? null : `${activo?.tagName.toLowerCase()} ${activo?.getAttribute('data-testid') ?? ''}`.trim();
        });
        if (dentro) fuera.push(dentro);
      }
      expect(fuera, 'con el panel modal el foco no sale de él').toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('asistente-panel')).toHaveCount(0);
      await expect(lanzador).toBeFocused();
    }
  });

  test('AC-02.1, AC-02.3: /reportar desmonta lanzador y panel y la conversación sigue al volver; sin lanzador en /reportar, modo documento y /entrar', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    await simularAsistente(page, [flujo(texto('Te explico cómo reportar.'), fin())]);

    await page.goto('/');
    await abrirPanel(page);
    await page.getByTestId('asistente-sugerencia-0').click();
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    // En móvil el panel ocupa la pantalla: se cierra para llegar a la navegación.
    if (isMobile) await page.getByTestId('btn-asistente-cerrar').click();

    await page.locator('a[href="/reportar"]').filter({ visible: true }).first().click();
    await page.waitForURL((url) => url.pathname === '/reportar');
    await expect(page.getByTestId('btn-asistente')).toHaveCount(0);
    await expect(page.getByTestId('asistente-panel')).toHaveCount(0);

    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/');
    await abrirPanel(page);
    await expect(page.getByTestId('asistente-bienvenida')).toHaveCount(0);
    await expect(page.getByTestId('asistente-mensaje-persona')).toHaveCount(1);
    await expect(ultimaRespuesta(page).getByTestId('asistente-respuesta-texto')).toHaveText('Te explico cómo reportar.');

    // DA-76: tampoco en las pantallas de credenciales (AC-13 E13.4).
    const ocultas = [
      '/reportar',
      '/verificar/QTP-2026-000104',
      '/ingresar',
      '/crear-cuenta',
      '/recuperar-contrasena',
      '/restablecer-contrasena',
      '/confirmar-correo',
      ...(SUPERFICIE === 'todo' ? ['/entrar'] : []),
    ];
    for (const ruta of ocultas) {
      await page.goto(ruta, { waitUntil: 'load' });
      await expect(page.locator('main')).toBeAttached();
      await esperarReposo(page);
      await expect(page.getByTestId('btn-asistente'), `sin lanzador en ${ruta}`).toHaveCount(0);
    }
  });

  test('AC-02.2: al imprimir no se ven ni el lanzador ni el panel', async ({ page, isMobile }) => {
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    await page.goto('/');
    await abrirPanel(page);

    await page.emulateMedia({ media: 'print' });
    await expect(page.getByTestId('btn-asistente')).toBeHidden();
    await expect(page.getByTestId('asistente-panel')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await expect(page.getByTestId('asistente-panel')).toBeVisible();
  });

  test('AC-03.2: axe sin violaciones serias en claro, oscuro y alto contraste con el panel abierto y con una respuesta completa', async ({ page, isMobile }) => {
    test.setTimeout(150_000);
    await preparar(page, isMobile);
    await interceptarSupabase(page);
    await simularAsistente(page, [
      flujo(
        texto('Para reportar:\n\n1. Abre **Reportar**.\n2. Toma la foto en vivo.\n\nMira [cómo funciona](/como-funciona).'),
        fin({
          enlaces: [{ ruta: '/como-funciona', etiqueta: 'Cómo funciona' }],
          sugerencias: ['¿Qué pasa después de enviar mi reporte?'],
          fuentes: [{ id: 'guia.pasos', titulo: 'Pasos para reportar' }],
        }),
      ),
    ]);

    await page.goto('/');
    await abrirPanel(page);
    await expect(page.getByTestId('asistente-bienvenida')).toBeVisible();
    expect(await violacionesTresModos(page), 'panel abierto con la bienvenida').toEqual([]);

    await page.getByTestId('asistente-sugerencia-0').click();
    await expect(ultimaRespuesta(page)).toHaveAttribute('data-estado', 'completa');
    expect(await violacionesTresModos(page), 'panel con una respuesta completa').toEqual([]);
  });
});

test('AS-R02: sin PUBLIC_API_URL no hay lanzador del asistente', async ({ page }) => {
  test.skip(Boolean(API_URL), 'Este build define PUBLIC_API_URL: el lanzador existe (lo cubren las pruebas de arriba)');
  await sembrarDecisionPrivacidad(page);
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.locator('main')).toBeAttached();
  await esperarReposo(page);
  await expect(page.getByTestId('btn-asistente')).toHaveCount(0);
});

test('AS-R02: superficie backoffice sin sesión del personal: sin lanzador en /entrar, /verificar ni /recuperar-contrasena', async ({ page }) => {
  test.skip(SUPERFICIE !== 'backoffice' || !API_URL, 'Solo en el build PUBLIC_SUPERFICIE=backoffice con PUBLIC_API_URL');
  await interceptarSupabase(page);
  for (const ruta of ['/entrar', '/verificar', '/recuperar-contrasena']) {
    await page.goto(ruta, { waitUntil: 'load' });
    await expect(page.locator('main')).toBeAttached();
    await esperarReposo(page);
    await expect(page.getByTestId('btn-asistente'), `sin lanzador en ${ruta}`).toHaveCount(0);
  }
});
