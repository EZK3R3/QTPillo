import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';

import { emularEsquema } from './fixtures/esquema';
import {
  AUTOR,
  CARD,
  EXPEDIENTE,
  interceptar,
  ORIGINAL_1,
  REDACTADA_1,
  REDACTADA_2,
  REPORTE,
  RESPUESTAS,
  SCORE,
  sesionSintetica,
  URL_SUPABASE,
  VALIDADOR,
  CLAVE_VISTA_EXPEDIENTE,
  configurado,
  hash,
  type Registro,
} from './fixtures/expediente';

/**
 * E1 y E8 — expediente en revisión (`/backoffice/:id`) SIN datos reales y SIN iniciar sesión.
 * La sesión del validador se inyecta en localStorage con un JWT sintético (nunca llega a Supabase) y
 * `rolGuard` decide igual que siempre: espera la sesión persistida y lee `perfiles.rol`, que aquí
 * responde la intercepción. Todas las lecturas de PostgREST y Storage se responden con fixtures
 * sintéticos; cualquier escritura (incluido un POST a `decisiones`) y cualquier petición del original
 * se abortan y se registran. `rpc/registrar_acceso_evidencia` responde como la base para derivadas y
 * el spec exige que cada GET de Storage llegue DESPUÉS del registro de acceso de esa evidencia (L09). Comprueba el visor redactado con el original deshabilitado, la score card,
 * la cadena, las cuatro acciones del mismo tamaño y axe en claro y oscuro.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

async function violacionesSeriasDe(page: Page, selector: string) {
  const resultado = await new AxeBuilder({ page }).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test.describe('expediente en revisión con datos interceptados (E1, E8)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env (la clave del almacenamiento de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('visor redactado, score card, cadena y decisión con acciones del mismo tamaño; axe en claro y oscuro; sin escrituras', async ({ page }) => {
    // Dos pasadas completas de axe sobre el expediente (DOM grande en `ng serve`) superan los 30 s por defecto con la suite en paralelo.
    test.setTimeout(120_000);
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page);

    await page.goto(`/backoffice/${REPORTE}`);
    const cabecera = page.getByTestId('expediente-cabecera');
    await expect(cabecera).toBeVisible();
    await expect(cabecera).toContainText(EXPEDIENTE);
    await expect(cabecera).toContainText('ciudadano');
    await expect(page.getByTestId('rol-actual')).toHaveText('Validador');

    // Navegación operativa: la consola «Integración» vuelve a enlazarse.
    await expect(page.getByTestId('nav-integracion')).toBeVisible();
    await expect(page.getByTestId('nav-verificar')).toBeVisible();

    // Cabecera y resumen en lenguaje operativo. La verificación pública vive en la fila de identidad, a la derecha,
    // con etiqueta corta visible y el texto completo como nombre accesible (CA-expediente-detalle-compacto).
    // Verificación pública como ícono: el texto completo es su nombre accesible y su globo.
    await expect(page.getByTestId('lnk-verificar-cabecera')).toHaveText('Ver verificación pública de este expediente');
    await expect(page.getByTestId('lnk-verificar-cabecera')).toHaveAttribute('aria-label', 'Ver verificación pública de este expediente');
    await expect(page.getByTestId('lnk-verificar-cabecera')).toHaveAttribute('href', `/backoffice/verificar/${EXPEDIENTE}`);
    await expect(page.getByTestId('expediente-cabecera').locator('.fila').getByTestId('lnk-verificar-cabecera')).toHaveCount(1);
    await expect(cabecera).toContainText('Análisis actual · versión 1');
    await expect(cabecera).toContainText('Recibido por el sistema');
    await expect(cabecera).toContainText('Fecha indicada por el dispositivo');
    await expect(page.locator('[data-testid="grupo-expediente"][data-grupo="vehiculo"]')).toContainText('Margen de precisión de la ubicación');
    // Sin retorno duplicado a la bandeja en la fila del número.
    await expect(page.locator('[data-testid="expediente-cabecera"] a[href="/backoffice"]')).toHaveCount(0);
    await expect(page.getByTestId('resumen-respaldo')).toContainText('Respaldo disponible: 2 evidencias');
    await expect(page.getByTestId('resumen-que')).toContainText('Propuesta automática; verifica el código con la evidencia');

    // Mesa de decisión (DA-87, RA-08, RA-12): sin índice sticky; siete apartados con su encabezado, su atajo y su ancla;
    // en la vista Detallada (la que siembra `interceptar`) todos abiertos y el resumen del caso a la vista.
    await expect(page.getByTestId('indice-expediente')).toHaveCount(0);
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'detallada');
    await expect(page.getByTestId('opcion-vista-detallada')).toHaveAttribute('aria-checked', 'true');
    const grupos = page.getByTestId('grupo-expediente');
    await expect(grupos).toHaveCount(7);
    expect(await grupos.evaluateAll((g) => g.map((x) => `${x.getAttribute('data-grupo')}:${x.getAttribute('data-abierto')}`))).toEqual([
      'guia:true', 'infraccion:true', 'vehiculo:true', 'evaluacion:true', 'analisis:true', 'decisiones:true', 'retroalimentacion:true',
    ]);
    for (const id of ['guia', 'infraccion', 'vehiculo', 'evaluacion', 'analisis', 'decisiones', 'retroalimentacion']) {
      await expect(page.getByTestId(`btn-grupo-${id}`)).toHaveAttribute('aria-expanded', 'true');
    }
    for (const ancla of ['exp-guia', 'exp-infraccion', 'exp-vehiculo', 'exp-score', 'exp-analisis', 'exp-decisiones', 'exp-retro']) {
      await expect(page.locator(`#${ancla}`)).toHaveCount(1);
    }
    await expect(page.getByTestId('resumen-caso')).toBeVisible();
    await expect(page.locator('[data-testid="navegacion-backoffice"] [data-testid="nav-bandeja"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="navegacion-backoffice"] [data-testid="nav-verificar"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="nav-cabecera-bandeja"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="nav-cabecera-verificar"]')).toHaveCount(0);
    await expect(page.locator('#exp-score')).toContainText('Evaluación de la evidencia');

    // Medición informativa del primer vistazo (no bloqueante): inicio de la evidencia con la guía plegada.
    const inicioEvidencia = await page.getByTestId('evidence-viewer').evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
    expect(inicioEvidencia).toBeGreaterThan(0);

    // Visor: imagen protegida activa, original deshabilitado, imagen como blob: y overlays.
    await page.locator('#exp-evidencia').scrollIntoViewIfNeeded();
    const visor = page.getByTestId('evidence-viewer');
    await expect(visor).toBeVisible();
    await expect(page.getByTestId('tab-redactada')).toHaveText('Imagen protegida');
    await expect(page.getByTestId('tab-redactada')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('tab-original')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('tab-original')).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByTestId('imagen-redactada')).toHaveAttribute('src', /^blob:/);
    await expect(page.getByTestId('deteccion').first()).toBeVisible();
    // Aviso del original compacto (nunca solo icono): texto breve y la instrucción completa a demanda.
    await expect(page.getByTestId('aviso-original')).toContainText('contiene datos personales');
    await expect(page.getByTestId('btn-detalle-original')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('instruccion-original')).toHaveCount(0);
    await page.getByTestId('btn-detalle-original').click();
    await expect(page.getByTestId('instruccion-original')).toContainText('contactá a administración');
    await expect(page.getByTestId('instruccion-original')).toContainText('indicá el número de expediente');
    // Capas: apagadas, los trazos y sus interruptores se ocultan y la leyenda de hallazgos permanece, con nota.
    await page.getByTestId('toggle-overlays').click();
    await expect(page.getByTestId('capas-visor')).toHaveCount(0);
    await expect(page.getByTestId('nota-capas')).toHaveText('Trazos ocultos. La lista de hallazgos permanece visible.');
    await expect(page.getByTestId('deteccion').first()).toBeVisible();
    await page.getByTestId('toggle-overlays').click();
    await expect(page.getByTestId('nota-capas')).toHaveCount(0);

    // Vehículo objetivo y propuesta sin jerga de motor ni fuentes técnicas. La placa
    // utilizable llega a la pantalla y nunca se muestra como «sin lectura».
    await page.locator('#exp-vehiculo').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('tipo-declarado')).toBeVisible();
    await expect(page.getByTestId('vehiculo-placa')).toContainText('QXT127');
    await expect(page.getByTestId('vehiculo-placa')).not.toContainText('sin lectura');
    await page.locator('#exp-infraccion').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('ficha-infraccion')).toBeVisible();
    await expect(page.getByTestId('ficha-infraccion')).toContainText('Multa estimada');
    await expect(page.getByTestId('propuesta').first()).toContainText('Confianza estimada');

    // Evaluación de la evidencia con el total agregado (mínimo de las evidencias) y sin fallo aritmético.
    await page.locator('#exp-score').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('score-card')).toBeVisible();
    await expect(page.getByTestId('score-total')).toHaveText(String(CARD.score));
    await expect(page.locator('#exp-score')).toContainText('Evaluación de la evidencia');
    await expect(page.getByTestId('score-card')).toContainText('Este puntaje no es una probabilidad de fraude');
    await expect(page.getByTestId('aviso-aritmetica')).toHaveCount(0);

    // Captura, contexto y trazabilidad en lenguaje operativo. Las aserciones de copy apuntan al cuerpo de cada
    // componente (data-testid), no al <h2> de la sección (#exp-*), que solo contiene el título.
    await page.locator('#exp-captura').scrollIntoViewIfNeeded();
    const captura = page.getByTestId('metadatos-captura');
    await expect(captura).toContainText('Comprobación de los archivos originales');
    await expect(captura).not.toContainText('SHA-256');
    await page.locator('#exp-analisis').scrollIntoViewIfNeeded();
    // La bajada vive en el dueño del título (fuera del `@defer`) y explica qué traza la sección.
    await expect(page.getByTestId('traza-bajada')).toHaveText('Corridas y comprobaciones realizadas para este expediente');
    const traza = page.getByTestId('trazabilidad-analisis');
    // Cabecera por niveles: principal (resultado + estado), intermedio (versión/intento) y fecha menor.
    await expect(traza).toContainText('Análisis actual');
    await expect(page.getByTestId('traza-estado')).toHaveText('Terminado');
    await expect(traza).toContainText('Versión 1');
    await expect(traza).toContainText('intento 1 de 3');
    await expect(traza).not.toContainText('pipeline');

    // Cadena de custodia íntegra: la banda es la única afirmación de integridad. Sin
    // decisiones humanas ni sello no hay tarjetas de firma/fecha ni el texto retirado.
    await page.locator('#exp-cadena').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('chain-timeline')).toBeVisible();
    await expect(page.getByTestId('evento-custodia')).toHaveCount(4);
    await expect(page.getByTestId('cadena-integra')).toContainText('Integridad comprobada para 4 eventos');
    await expect(page.getByTestId('chain-timeline')).not.toContainText('Historial sin alteraciones');
    await expect(page.getByTestId('chain-timeline')).not.toContainText('nada se borró');
    await expect(page.getByTestId('cadena-firma')).toHaveCount(0);
    await expect(page.getByTestId('cadena-sellos')).toHaveCount(0);
    await expect(page.getByTestId('chain-timeline')).toContainText('registro de consultas y acciones');
    await expect(page.getByTestId('propuesta')).toHaveCount(2);
    for (const propuesta of await page.getByTestId('propuesta').all()) await expect(propuesta.locator('ul.guardrails li')).toHaveCount(4);

    // Decisión: cuatro acciones habilitadas con el mismo tamaño en píxeles.
    const acciones = ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado'].map((id) => page.getByTestId(id));
    for (const accion of acciones) await expect(accion).toBeEnabled();
    const cajas = await Promise.all(acciones.map((a) => a.boundingBox()));
    const [primera] = cajas;
    expect(primera?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(primera?.height ?? 0).toBeGreaterThanOrEqual(44);
    for (const caja of cajas) {
      expect(Math.abs((caja?.width ?? 0) - (primera?.width ?? -1))).toBeLessThanOrEqual(0.5);
      expect(Math.abs((caja?.height ?? 0) - (primera?.height ?? -1))).toBeLessThanOrEqual(0.5);
    }

    // Elegir una acción no escribe nada y registrar sigue bloqueado sin motivo.
    await page.getByTestId('btn-rechazar').click();
    await expect(page.getByTestId('btn-registrar-decision')).toBeDisabled();

    // Ningún detalle técnico retirado vuelve a aparecer en la pantalla completa.
    const texto = await page.getByTestId('expediente').innerText();
    for (const retirado of ['Hash de cabeza', 'Redactada', 'Mapa forense', 'NeuroCNT', 'VLM', 'Motor de reglas', 'Score bruto', 'Perfil', 'pipeline', 'Ed25519']) {
      expect(texto, `no debería reaparecer «${retirado}»`).not.toContain(retirado);
    }

    // Los errores de consola se evalúan ANTES de inyectar axe: axe-core intenta leer las hojas de
    // estilo de terceros con fetch() y eso dispara, a propósito, la CSP (connect-src) de la app.
    expect(errores).toEqual([]);

    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    expect(await violacionesSerias(page)).toEqual([]);

    // Custodia (L09): cada descarga de una derivada va precedida del registro de acceso de ESA evidencia.
    const rutaAId = new Map(
      (RESPUESTAS['evidencias'] as { id: string; ruta_storage: string }[]).map((e) => [e.ruta_storage, e.id] as const),
    );
    const descargas = registro.accesos.filter((a) => a.startsWith('storage:'));
    expect(descargas.length).toBeGreaterThanOrEqual(2);
    for (const descarga of descargas) {
      const indice = registro.accesos.indexOf(descarga);
      const id = rutaAId.get(descarga.slice('storage:'.length));
      expect(id, `ruta sin evidencia: ${descarga}`).toBeTruthy();
      expect(registro.accesos.slice(0, indice), `${descarga} sin registro de acceso previo`).toContain(`rpc:${id}`);
    }
    expect(registro.accesos.filter((a) => a.startsWith('rpc:')).sort()).toEqual([`rpc:${REDACTADA_1}`, `rpc:${REDACTADA_2}`]);

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });

  test('custodia muestra firma y sello solo con dato; la placa distingue sus estados y la consulta fallida no es lista vacía', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const vehiculo = (placa: string | null, intentoEstado: string, confianza: number | null) => ({
      id: '0e2e0000-0000-4000-8000-000000000301',
      evidencia_id: ORIGINAL_1,
      es_objetivo: true,
      bbox: [0.3, 0.35, 0.4, 0.3],
      tipo_vehiculo: 'carro',
      placa,
      placa_legible: true,
      placa_confianza: confianza,
      intento_estado: intentoEstado,
      consulta_fallida: false,
    });
    const decision = {
      secuencia: 5,
      accion: 'decision_registrada',
      actor_tipo: 'validador',
      ocurrido_en: '2026-09-14T15:10:00Z',
      hash: hash('5'),
      firma: '\\x00',
      clave_firma_id: null,
      payload: { accion: 'aprobar', via: 'api', decision_id: '0e2e0000-0000-4000-8000-000000000901' },
    };

    // (1) Con decisión firmada y sello: firma y fecha aparecen; sin el texto retirado.
    await conRespuestas(
      {
        custodia_eventos: [...(RESPUESTAS['custodia_eventos'] as unknown[]), decision],
        sellos_tiempo: [{ id: '0e2e0000-0000-4000-8000-000000000801', objetivo_tipo: 'expediente', proveedor: 'opentimestamps', estado: 'fallido', solicitado_en: '2026-09-14T15:11:00Z', confirmado_en: null, hash_sellado: null }],
        vehiculos_reporte: [vehiculo('QXT127', 'obtenida', 0.93)],
      },
      async () => {
        const registro = await interceptar(page);
        await page.goto(`/backoffice/${REPORTE}`);
        await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
        await expect(page.getByTestId('resumen-vehiculo')).toContainText('Placa QXT127');
        await page.locator('#exp-vehiculo').scrollIntoViewIfNeeded();
        await expect(page.getByTestId('vehiculo-placa')).toContainText('QXT127');
        await page.locator('#exp-cadena').scrollIntoViewIfNeeded();
        await expect(page.getByTestId('cadena-firma')).toBeVisible();
        await expect(page.getByTestId('sello-fallido').first()).toBeVisible();
        await expect(page.getByTestId('chain-timeline')).not.toContainText('Historial sin alteraciones');
        expect(registro.escrituras).toEqual([]);
        expect(registro.sinFixture).toEqual([]);
      },
    );

    // (2) Sin intento terminado: «La placa todavía no se ha leído».
    await conRespuestas({ vehiculos_reporte: [vehiculo(null, 'no_intentada', null)] }, async () => {
      await interceptar(page);
      await page.goto(`/backoffice/${REPORTE}`);
      await page.locator('#exp-vehiculo').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('placa-mensaje')).toContainText('La placa todavía no se ha leído');
    });

    // (3) Intento terminado sin resultado: «No se pudo leer la placa».
    await conRespuestas({ vehiculos_reporte: [vehiculo(null, 'sin_resultado', null)] }, async () => {
      await interceptar(page);
      await page.goto(`/backoffice/${REPORTE}`);
      await page.locator('#exp-vehiculo').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('placa-mensaje')).toContainText('No se pudo leer la placa');
    });

    // (4) Consulta fallida: mensaje propio, nunca una lista vacía silenciosa.
    await conRespuestas({ vehiculos_reporte: [vehiculo('QXT127', 'obtenida', 0.93)] }, async () => {
      const registro = await interceptar(page, { fallar: ['vehiculos_reporte'] });
      await page.goto(`/backoffice/${REPORTE}`);
      await page.locator('#exp-vehiculo').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('placa-mensaje')).toContainText('No pudimos consultar la lectura de placa en este momento');
      expect(registro.escrituras).toEqual([]);
    });
  });

  test('guía en lenguaje de revisión, hito pendiente que no es fallo y axe del diálogo en claro y oscuro', async ({ page }) => {    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page);

    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();

    // Panel «Guía de este estado»: rótulos operativos y decisiones como posibilidades.
    const guia = page.getByTestId('guia-estado');
    await guia.scrollIntoViewIfNeeded();
    await expect(page.getByTestId('btn-grupo-guia')).toHaveAttribute('aria-expanded', 'true');
    await expect(guia).toContainText('Qué está pasando');
    await expect(guia).toContainText('Se actualizó por');
    await expect(guia).toContainText('Decisiones posibles en este estado');
    await expect(guia).toContainText('Son decisiones que pueden corresponder a este estado');
    await expect(guia).not.toContainText('Acciones permitidas');
    await expect(guia).not.toContainText('Lo produce');
    await expect(guia).not.toContainText('Eventos esperados');
    // Lectura progresiva: una sola entrada; la secuencia al abrir y el resto a demanda.
    await expect(guia.getByTestId('btn-guia-completa')).toHaveCount(1);
    await expect(guia.getByTestId('guia-antes-decidir')).toContainText('Antes de decidir');
    await expect(guia.getByTestId('guia-que-hacer').locator('li')).toHaveCount(3);
    await expect(guia.getByTestId('guia-detalle-demanda')).toContainText('Se actualizó por');

    // Hitos: uno registrado y uno pendiente; el pendiente no se anuncia como falla.
    const eventos = guia.getByTestId('guia-eventos');
    await expect(eventos).toContainText('Registrado');
    await expect(eventos).toContainText('Todavía no registrado');
    await expect(eventos).toContainText('contacta con administración');
    const pendiente = eventos.locator('.evento[data-presente="false"]').first();
    expect((await pendiente.getAttribute('aria-label')) ?? '').not.toMatch(/error|falla|alarma/i);

    // Guía completa: pestañas y copy de revisión, sin jerga técnica.
    await guia.getByTestId('btn-guia-completa').click();
    const dialogo = page.getByTestId('dialogo-guia-estados');
    await expect(dialogo).toBeVisible();
    await expect(dialogo.getByTestId('tab-guia-analisis')).toHaveText('Qué pasó con el análisis');
    await expect(dialogo.getByTestId('tab-guia-eventos')).toHaveText('Historial de custodia');
    await expect(dialogo).toContainText('Qué está pasando');
    await expect(dialogo).toContainText('Se actualizó por');
    await expect(dialogo).toContainText('Decisiones posibles en este estado');
    await expect(dialogo).toContainText('Posibles estados siguientes');
    await expect(dialogo).not.toContainText('Lo produce');
    await expect(dialogo).not.toContainText('se firma (Ed25519)');

    await emularEsquema(page, 'light');
    expect(await violacionesSeriasDe(page, '[data-testid="dialogo-guia-estados"]')).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    expect(await violacionesSeriasDe(page, '[data-testid="dialogo-guia-estados"]')).toEqual([]);

    await dialogo.getByTestId('btn-cerrar-guia').click();
    await expect(dialogo).toHaveCount(0);

    // Detalle de un evento: comprensión sin emisor técnico ni algoritmo de firma. La cadena vive
    // plegada (CA-cadena-custodia-colapsable), así que se abre su ventana para inspeccionar el evento.
    await page.locator('#exp-cadena').scrollIntoViewIfNeeded();
    await page.getByTestId('toggle-cadena').click();
    const dialogoCadena = page.getByTestId('dialogo-historial-cadena');
    await expect(dialogoCadena).toBeVisible();
    const detalle = dialogoCadena.locator('[data-testid="evento-custodia"][data-accion="reporte_creado"] [data-testid="evento-detalle"]');
    await detalle.scrollIntoViewIfNeeded();
    await detalle.locator('summary').click();
    await expect(detalle).toContainText('Qué ocurrió');
    await expect(detalle).toContainText('Qué comprobar');
    await expect(detalle).toContainText('Cuándo pedir ayuda');
    const textoDetalle = (await detalle.textContent()) ?? '';
    expect(textoDetalle).not.toContain('Emisor');
    expect(textoDetalle).not.toContain('Trigger');
    expect(textoDetalle).not.toContain('Ed25519');

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });

  test('alertas por señal: desfase y alarma de evento con causa/acción en spans propios (interpolada íntegra)', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);

    const reporte = { ...(RESPUESTAS['reportes'] as Record<string, unknown>[])[0], capturado_en: '2026-09-06T04:00:00Z' };
    const alarma = { secuencia: 5, accion: 'reporte_creado', actor_tipo: 'ciudadano', ocurrido_en: '2026-09-14T15:06:00Z', hash: hash('5'), firma: null, clave_firma_id: null, payload: { origen_captura: 'live', ciudad_id: '05001' } };
    await conRespuestas({ reportes: [reporte], custodia_eventos: [...(RESPUESTAS['custodia_eventos'] as unknown[]), alarma] }, async () => {
      const registro = await interceptar(page);
      await page.goto(`/backoffice/${REPORTE}`);
      await expect(page.getByTestId('expediente-cabecera')).toBeVisible();

      // El desfase vive solo en la cabecera (chip-desfase) y no se repite como alerta (RA-05, RA-06); la alarma del
      // evento es un chip con su detalle desplegable, con causa y acción en spans propios (interpolada íntegra).
      const chipDesfase = page.getByTestId('expediente-cabecera').getByTestId('chip-desfase');
      await expect(chipDesfase).toBeVisible();
      await expect(chipDesfase).toContainText('Difiere de la recepción en 8 días 11 h (más de 5 min)');
      const chips = page.getByTestId('alerta-chip');
      await expect(chips).toHaveCount(1);
      await expect(page.getByTestId('alertas-chips')).not.toContainText('Difiere de la recepción');
      await expect(page.getByTestId('btn-alerta-0')).toHaveAttribute('aria-expanded', 'false');
      await page.getByTestId('btn-alerta-0').click();
      await expect(page.getByTestId('btn-alerta-0')).toHaveAttribute('aria-expanded', 'true');
      const detalle = page.getByTestId('alerta-chip-detalle').first();
      await expect(detalle.locator('.causa')).toHaveText('El nacimiento del expediente no es la secuencia 1 (es la #5).');
      await expect(detalle.locator('.accion')).toHaveText(
        'Si el origen declarado no coincide con los metadatos, pedir ayuda a administración para revisarlo.',
      );
      // Sin contador «alertas: N» en el párrafo del respaldo.
      await expect(page.getByTestId('resumen-respaldo')).not.toContainText('alertas:');

      expect(registro.escrituras).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });

  test('alerta de evidencia inaccesible: referencia de la evidencia por su orden', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    // La segunda evidencia no tiene derivada protegida: el primer vistazo lo dice con su referencia.
    const evidencias = (RESPUESTAS['evidencias'] as { id: string }[]).filter((e) => e.id !== REDACTADA_2);
    await conRespuestas({ evidencias }, async () => {
      const registro = await interceptar(page);
      await page.goto(`/backoffice/${REPORTE}`);
      await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
      const chip = page.getByTestId('alerta-chip');
      await expect(chip).toHaveCount(1);
      await expect(chip.getByTestId('alerta-referencia')).toHaveText('Evidencia 2');
      await page.getByTestId('btn-alerta-0').click();
      const detalle = page.getByTestId('alerta-chip-detalle').first();
      await expect(detalle.locator('.causa')).toHaveText('No está disponible la imagen protegida.');
      await expect(detalle.locator('.accion')).toHaveText('No decidas sin poder revisar la evidencia; recargá o escalá el caso.');
      // Prefijo separado del texto que sigue y guion causa—acción con espacios a ambos lados.
      const prefijo = detalle.getByTestId('alerta-prefijo');
      await expect(prefijo).toHaveText(/Requiere atención|A tener en cuenta/);
      const separacion = await prefijo.evaluate((el) => {
        const estilo = getComputedStyle(el);
        return { display: estilo.display, flexBasis: estilo.flexBasis };
      });
      expect(separacion.display === 'block' || separacion.flexBasis === '100%').toBe(true);
      const margenSeparador = await detalle.locator('.separador').first().evaluate((el) => getComputedStyle(el).marginLeft);
      expect(parseFloat(margenSeparador)).toBeGreaterThan(0);
      expect(registro.escrituras).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });

  test('costura productiva del detalle: verificación en la fila, alertas completas abajo y síntesis que remite al fundamento', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);

    // Desfase anómalo: garantiza al menos una alerta real que recorre los cuatro puntos del CA en un mismo expediente.
    const reporte = { ...(RESPUESTAS['reportes'] as Record<string, unknown>[])[0], capturado_en: '2026-09-06T04:00:00Z' };
    await conRespuestas({ reportes: [reporte] }, async () => {
      const registro = await interceptar(page);
      await page.goto(`/backoffice/${REPORTE}`);
      await expect(page.getByTestId('expediente-cabecera')).toBeVisible();

      // (1) Verificación en la fila de identidad, a la derecha, etiqueta corta + texto completo a demanda.
      const cabecera = page.getByTestId('expediente-cabecera');
      const fila = cabecera.locator('.fila');
      const enlace = page.getByTestId('lnk-verificar-cabecera');
      await expect(fila.getByTestId('lnk-verificar-cabecera')).toBeVisible();
      await expect(enlace).toHaveText('Ver verificación pública de este expediente');
      await expect(enlace).toHaveAttribute('aria-label', 'Ver verificación pública de este expediente');
      await expect(enlace).toHaveAttribute('href', `/backoffice/verificar/${EXPEDIENTE}`);
      const tooltip = cabecera.locator('#tooltip-verificacion-fila');
      await expect(tooltip).toBeHidden();
      await enlace.hover();
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toHaveText('Ver verificación pública de este expediente');
      await page.mouse.move(0, 0);
      await expect(tooltip).toBeHidden();
      // El foco de teclado también revela el texto completo (no solo el mouse).
      await enlace.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(tooltip).toBeVisible();

      // (2) El desfase anómalo es un chip en la fila de la cabecera, con el texto completo en su nombre accesible, y no se
      // repite como alerta: con solo el desfase no hay chips de alerta. La tarjeta de respaldo no lista alertas.
      await expect(fila.getByTestId('chip-desfase')).toBeVisible();
      await expect(fila.getByTestId('chip-desfase')).toHaveAttribute('data-tono', /aviso|alarma/);
      await expect(page.getByTestId('alerta-chip')).toHaveCount(0);
      await expect(page.getByTestId('resumen-respaldo')).not.toContainText('Requiere atención');

      // (4) Síntesis reetiquetada que remite al fundamento; la ficha completa sigue con su sello.
      const que = page.getByTestId('resumen-que');
      await expect(que).toContainText('Qué propone el análisis');
      await expect(que).not.toContainText('Qué se denuncia');
      await expect(que).toContainText('Ver fundamento completo en Infracción propuesta');
      await page.locator('#exp-infraccion').scrollIntoViewIfNeeded();
      const ficha = page.getByTestId('ficha-infraccion').first();
      await expect(ficha).toBeVisible();
      await expect(ficha).toContainText('Propuesta · no es una decisión');
      await expect(ficha).toContainText('C.02');

      expect(registro.escrituras).toEqual([]);
      expect(registro.storageNoPermitido).toEqual([]);
      expect(registro.authRed).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });

  test('ficha legible: referencia corta, multa en dos niveles y confianza única (costura productiva)', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);

    const LARGA = 'Resolución 3027 de 2010, Ministerio de Transporte | SUIN: x · SISJUR: y https://ejemplo.test/norma';
    const infracciones = [
      {
        codigo: 'C.02',
        descripcion: 'Estacionar en sitios prohibidos (sintético)',
        articulo_cnt: 'Ley 769/2002 art. 131 lit. C.2',
        categoria: 'C',
        cuantia_smldv: 15,
        inmoviliza: false,
        fuente_normativa: LARGA,
        verificado: true,
      },
    ];
    const clasificaciones = [
      {
        id: '0e2e0000-0000-4000-8000-000000000401',
        fuente: 'vlm',
        codigo_infraccion: 'C.02',
        literal: null,
        confianza: 0.81,
        razonamiento: 'Carro detenido sobre el andén peatonal (sintético).',
        esquema_valido: true,
        guardrails: { texto_en_imagen: false },
        detalle: {},
        creado_en: '2026-09-14T15:04:00Z',
      },
    ];
    await conRespuestas({ infracciones, clasificaciones }, async () => {
      const registro = await interceptar(page);
      await page.goto(`/backoffice/${REPORTE}`);
      await expect(page.getByTestId('expediente-cabecera')).toBeVisible();

      await page.locator('#exp-infraccion').scrollIntoViewIfNeeded();
      const ficha = page.getByTestId('ficha-infraccion').first();
      await expect(ficha).toBeVisible();
      await expect(ficha).toContainText('Propuesta · no es una decisión');
      await expect(page.getByTestId('expediente')).not.toContainText('Propuestas automáticas');

      // (1) Referencia corta sin identificadores y completa a demanda, nativo y re-cerrable.
      const corta = page.getByTestId('ficha-fuente-corta');
      await expect(corta).toHaveText('Resolución 3027 de 2010, Ministerio de Transporte');
      await expect(corta).not.toContainText('SUIN');
      await expect(corta).not.toContainText('https');
      const detalle = page.getByTestId('ficha-fuente-detalle');
      const completa = detalle.locator('p');
      await expect(completa).toBeHidden();
      await detalle.locator('summary').click();
      await expect(completa).toBeVisible();
      await expect(completa).toContainText('SUIN');
      await expect(completa).toContainText(LARGA);
      await detalle.locator('summary').click();
      await expect(completa).toBeHidden();

      // (2) Multa en dos niveles: principal SMLDV y equivalente en pesos.
      await expect(page.getByTestId('ficha-multa-principal')).toHaveText('15 salarios mínimos diarios (SMLDV)');
      await expect(page.getByTestId('ficha-multa-equivalente')).toContainText('Equivalente:');

      // (3) Una sola propuesta: sin línea agregada.
      await expect(page.getByTestId('ficha-propuestas-resumen')).toHaveCount(0);
      await expect(page.getByTestId('propuesta')).toHaveCount(1);

      // (4) Frase llana; «Confianza estimada» rotulada una vez y el número solo en la cifra.
      const tarjeta = page.getByTestId('propuesta').first();
      await expect(tarjeta.locator('.frase')).toContainText('Propone esta infracción. Confirma o corrige.');
      await expect(tarjeta.locator('.frase')).not.toContainText('0,81');
      await expect(page.getByTestId('propuesta-confianza-etiqueta')).toHaveText('Confianza estimada');
      await expect(page.getByTestId('propuesta-confianza')).toHaveText('0,81');

      await emularEsquema(page, 'light');
      expect(await violacionesSerias(page)).toEqual([]);
      await emularEsquema(page, 'dark');
      expect(await violacionesSerias(page)).toEqual([]);

      expect(registro.escrituras).toEqual([]);
      expect(registro.storageNoPermitido).toEqual([]);
      expect(registro.authRed).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });

  const reportesBase = () => (RESPUESTAS['reportes'] as Record<string, unknown>[])[0];

  /** Inyecta la sesión sintética, intercepta el expediente con el reporte dado y abre el panel «Decisión». */
  async function abrirExpediente(page: Page, reporte: Record<string, unknown>): Promise<Registro> {
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page, { reportes: [reporte] });
    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
    await page.getByTestId('decision').scrollIntoViewIfNeeded();
    return registro;
  }

  test('relato del ciudadano rotulado, texto plano inerte y ausencia honesta', async ({ page }) => {
    test.setTimeout(120_000);
    const relato = '<b>Hola</b> <script>alert(1)</script> https://ejemplo.com/x\nsegunda línea';
    const registro = await abrirExpediente(page, { ...reportesBase(), descripcion_ciudadano: relato });

    await page.locator('#exp-contexto').scrollIntoViewIfNeeded();
    const bloque = page.getByTestId('relato-ciudadano');
    await expect(bloque).toBeVisible();
    await expect(bloque).toContainText('Relato del ciudadano — no verificado');
    // Rótulo de autoría del recuadro (la procedencia ya no es una línea suelta, sin duplicar la autoría).
    const recuadro = page.locator('[data-testid="relato-ciudadano"] .relato-recuadro');
    await expect(recuadro).toBeVisible();
    await expect(page.getByTestId('relato-rotulo')).toHaveText('Lo que escribió quien reportó');
    await expect(bloque).toContainText('El sistema no lo comprobó.');
    const texto = page.getByTestId('relato-texto');
    await expect(texto).toContainText('<script>alert(1)</script>');
    await expect(texto).toContainText('https://ejemplo.com/x');
    await expect(texto.locator('a[href], script, b')).toHaveCount(0);
    await expect(page.getByTestId('relato-sin-dato')).toHaveCount(0);
    // Peso principal del relato: color/tamaño de texto principal, por encima de la advertencia secundaria
    // (superficie neutra; sin semántica de éxito/evidencia).
    const estilosTexto = await texto.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, fontSize: s.fontSize };
    });
    const estilosAdvertencia = await page.locator('[data-testid="relato-ciudadano"] .advertencia').evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, fontSize: s.fontSize };
    });
    expect(estilosTexto.color).not.toBe(estilosAdvertencia.color);
    expect(estilosTexto.fontSize).not.toBe(estilosAdvertencia.fontSize);

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });

  test('sin relato: ausencia honesta con copy neutro', async ({ page }) => {
    test.setTimeout(120_000);
    const registro = await abrirExpediente(page, reportesBase());

    await page.locator('#exp-contexto').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('relato-sin-dato')).toContainText('No hay relato disponible para este expediente.');
    await expect(page.getByTestId('relato-texto')).toHaveCount(0);

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });

  test('error_analisis no propio: solo Devolver disponible y cada bloqueo explica el motivo al pasar, enfocar y tocar', async ({ page }) => {
    test.setTimeout(120_000);
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

    const registro = await abrirExpediente(page, { ...reportesBase(), estado: 'error_analisis', score_vigente_id: null });

    await expect(page.getByTestId('btn-devolver')).toBeEnabled();
    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-duplicado']) await expect(page.getByTestId(id)).toBeDisabled();

    const aprobar = page.getByTestId('btn-aprobar');
    const envoltorio = page.getByTestId('btn-aprobar-envoltorio');
    const motivo = page.getByTestId('btn-aprobar-motivo');
    await expect(motivo).not.toBeVisible();

    await envoltorio.hover();
    await expect(motivo).toBeVisible();
    await expect(motivo).toContainText('Error de análisis');
    await expect(motivo).toContainText('Puedes «Devolver».');
    await expect(aprobar).toHaveAttribute('aria-describedby', (await motivo.getAttribute('id')) ?? '');

    await envoltorio.focus();
    await expect(motivo).toBeVisible();

    await envoltorio.click();
    await expect(aprobar).toBeDisabled();
    await expect(motivo).toBeVisible();

    expect(errores).toEqual([]);

    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await violacionesSerias(page)).toEqual([]);

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });

  test('reporte propio en error_analisis: aviso general, cuatro acciones bloqueadas y motivo compuesto sin escrituras', async ({ page }) => {
    test.setTimeout(120_000);
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

    const registro = await abrirExpediente(page, { ...reportesBase(), estado: 'error_analisis', score_vigente_id: null, autor_id: VALIDADOR });

    await expect(page.getByTestId('aviso-reporte-propio')).toBeVisible();
    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) await expect(page.getByTestId(id)).toBeDisabled();

    await page.getByTestId('btn-aprobar-envoltorio').hover();
    const aprobar = page.getByTestId('btn-aprobar-motivo');
    await expect(aprobar).toBeVisible();
    await expect(aprobar).toContainText('Error de análisis');
    await expect(aprobar).toContainText('No puedes decidir sobre un reporte que tú mismo creaste.');

    await page.getByTestId('btn-devolver-envoltorio').hover();
    const devolver = page.getByTestId('btn-devolver-motivo');
    await expect(devolver).toBeVisible();
    await expect(devolver).toContainText('No puedes decidir sobre un reporte que tú mismo creaste.');
    await expect(devolver).not.toContainText('Error de análisis');
    await expect(devolver).not.toContainText('Puedes «Devolver».');

    expect(errores).toEqual([]);

    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await violacionesSerias(page)).toEqual([]);

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });

  test('en revisión las cuatro acciones habilitadas no muestran motivo ni ayuda de bloqueo', async ({ page }) => {
    test.setTimeout(120_000);
    const registro = await abrirExpediente(page, reportesBase());

    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) {
      const accion = page.getByTestId(id);
      await expect(accion).toBeEnabled();
      await expect(page.getByTestId(`${id}-motivo`)).toHaveCount(0);
      await expect(accion).not.toHaveAttribute('aria-describedby', /.+/);
    }

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });
});

test.describe('mesa de decisión: Simplificada por defecto, apartados plegables y atajos (RA-01, RA-02, RA-08, RA-10)', () => {
  test.skip(() => !configurado, 'Falta PUBLIC_SUPABASE_URL (apps/web/.env o el entorno): la clave del almacenamiento de la sesión sale de ahí');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('sin preferencia abre en Simplificada con los siete apartados plegados; v, 3 y e alternan sin escribir ni registrar accesos', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page, { vista: null });

    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'simplificada');
    await expect(page.getByTestId('opcion-vista-simplificada')).toHaveAttribute('aria-checked', 'true');
    const grupos = page.getByTestId('grupo-expediente');
    await expect(grupos).toHaveCount(7);
    expect(await grupos.evaluateAll((g) => g.map((x) => x.getAttribute('data-abierto')))).toEqual(Array(7).fill('false'));
    // Plegado, cada apartado dice en una línea lo que contiene.
    await expect(page.getByTestId('grupo-resumen')).toHaveCount(7);
    // Lo que decide va en la mesa: visor y tarjetas de infracción, vehículo y evaluación, sin el resumen del caso.
    await expect(page.getByTestId('evidence-viewer')).toBeVisible();
    for (const tipo of ['infraccion', 'vehiculo', 'evaluacion']) {
      await expect(page.locator(`[data-testid="afirmacion"][data-tipo="${tipo}"]`)).toBeVisible();
    }
    await expect(page.getByTestId('resumen-caso')).toHaveCount(0);
    await expect(page.getByTestId('dato-autor')).toHaveCount(0);
    await expect(page.getByTestId('barra-decision')).toBeVisible();
    const accesos = registro.accesos.length;

    // Detallada: todos abiertos, el resumen del caso y la preferencia guardada con su forma exacta.
    await page.getByTestId('opcion-vista-detallada').click();
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'detallada');
    expect(await grupos.evaluateAll((g) => g.map((x) => x.getAttribute('data-abierto')))).toEqual(Array(7).fill('true'));
    await expect(page.getByTestId('resumen-caso')).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), CLAVE_VISTA_EXPEDIENTE)).toBe('{"esquema":1,"modo":"detallada"}');

    // Atajos: v vuelve a Simplificada; 3 alterna «Vehículo y captura»; e abre y cierra todos.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('v');
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'simplificada');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('3');
    await expect(page.locator('[data-testid="grupo-expediente"][data-grupo="vehiculo"]')).toHaveAttribute('data-abierto', 'true');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('e');
    expect(await grupos.evaluateAll((g) => g.map((x) => x.getAttribute('data-abierto')))).toEqual(Array(7).fill('true'));
    await page.getByTestId('btn-alternar-grupos').click();
    expect(await grupos.evaluateAll((g) => g.map((x) => x.getAttribute('data-abierto')))).toEqual(Array(7).fill('false'));

    // Abrir, plegar o cambiar de vista no escribe ni registra accesos nuevos.
    expect(registro.escrituras).toEqual([]);
    expect(registro.retro).toEqual([]);
    expect(registro.accesos.length).toBe(accesos);
    expect(registro.authRed).toEqual([]);
  });

  test('una preferencia con otra forma se ignora: abre en Simplificada (lectura con fallo cerrado)', async ({ page }) => {
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    await page.addInitScript((k) => localStorage.setItem(k, '{"esquema":2,"modo":"detallada"}'), CLAVE_VISTA_EXPEDIENTE);
    const registro = await interceptar(page, { vista: null });
    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'simplificada');
    expect(registro.escrituras).toEqual([]);
  });

  test('la retroalimentación sale solo con una acción explícita y por registrar_retroalimentacion (RB-01, RB-02)', async ({ page }) => {
    test.setTimeout(120_000);
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page);
    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
    const controles = page.locator('[data-testid="afirmacion"][data-tipo="infraccion"] [data-testid="controles-retro"]').first();
    test.skip(
      (await page.getByTestId('controles-retro').count()) === 0,
      'Las RPC de retroalimentación se publican en database.types.ts tras el db push: sin tipos la interfaz las oculta',
    );
    // Abrir el expediente y los apartados no envía nada.
    expect(registro.retro).toEqual([]);
    await controles.getByTestId('btn-retro-correcto').click();
    expect(registro.retro).toEqual([]);
    await controles.getByTestId('btn-retro-guardar').click();
    await expect(controles.getByTestId('retro-estado')).toHaveAttribute('data-estado', 'guardado');
    expect(registro.retro).toHaveLength(1);
    expect(registro.retro[0]).toMatchObject({ version: 1, reporte_id: REPORTE, campo: 'infraccion', objetivo_tipo: 'clasificacion', veredicto: 'correcto', valor_corregido: null });
    // La solicitud nunca lleva lo que fija el servidor.
    expect(Object.keys(registro.retro[0] as object)).not.toEqual(expect.arrayContaining(['valor_sistema']));
    expect(registro.escrituras).toEqual([]);
  });
});

test.describe('historiales colapsables del expediente (CA-cadena-custodia-colapsable)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env (la clave del almacenamiento de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('resúmenes plegados, ventanas independientes y actividad de 201 con paginación y axe', async ({ page }) => {
    test.setTimeout(120_000);

    // 201 registros con el mismo `ocurrido_en`: el desempate por id DESC deja 201 primero y 1 último.
    const AUDITORIA_201 = Array.from({ length: 201 }, (_, i) => ({
      id: 201 - i,
      accion: 'verify.publico',
      actor_tipo: 'ciudadano',
      ocurrido_en: '2026-09-14T15:00:00Z',
      resultado: 'ok',
    }));

    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page, { auditoria: AUDITORIA_201 });

    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();

    // Ambas secciones nacen plegadas con su resumen: la secuencia más alta y el total exacto.
    await page.locator('#exp-cadena').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('toggle-cadena')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('toggle-actividad')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('resumen-cadena')).toContainText('#4');
    await expect(page.getByTestId('resumen-actividad')).toContainText('201 registros');
    await expect(page.getByTestId('resumen-actividad')).toContainText('Consulta de la verificación pública');

    // Abrir y cerrar la cadena no altera el estado de actividad.
    await page.getByTestId('toggle-cadena').click();
    const dialogoCadena = page.getByTestId('dialogo-historial-cadena');
    await expect(dialogoCadena).toBeVisible();
    await expect(dialogoCadena.getByTestId('evento-custodia')).toHaveCount(4);
    await expect(page.getByTestId('dialogo-historial-actividad')).toHaveCount(0);
    await expect(page.getByTestId('toggle-cadena')).toHaveAttribute('aria-expanded', 'true');
    await dialogoCadena.getByTestId('btn-cerrar-historial').click();
    await expect(dialogoCadena).toHaveCount(0);
    await expect(page.getByTestId('toggle-cadena')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('toggle-actividad')).toHaveAttribute('aria-expanded', 'false');

    // Abrir actividad deja cadena plegada; el historial completo se recorre en su ventana.
    await page.getByTestId('toggle-actividad').click();
    const dialogoActividad = page.getByTestId('dialogo-historial-actividad');
    await expect(dialogoActividad).toBeVisible();
    await expect(page.getByTestId('toggle-cadena')).toHaveAttribute('aria-expanded', 'false');
    await expect(dialogoActividad.getByTestId('pagina-actividad')).toHaveText('1–200 de 201');
    await expect(dialogoActividad.getByTestId('actividad-anterior')).toBeDisabled();
    await expect(dialogoActividad.getByTestId('actividad-siguiente')).toBeEnabled();
    await expect(dialogoActividad.locator('.punto-operativo').first()).toBeVisible();
    const tipoMarcador = await dialogoActividad.locator('.punto-operativo').first().evaluate((el) => getComputedStyle(el).borderRadius);
    expect(tipoMarcador).toBe('50%');

    await dialogoActividad.getByTestId('actividad-siguiente').click();
    await expect(dialogoActividad.getByTestId('pagina-actividad')).toHaveText('201–201 de 201');
    await expect(dialogoActividad.getByTestId('actividad-anterior')).toBeEnabled();
    await expect(dialogoActividad.getByTestId('actividad-siguiente')).toBeDisabled();
    await expect(dialogoActividad.locator('.punto-operativo')).toHaveCount(1);

    // Axe sobre la ventana abierta en claro y oscuro.
    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    expect(await violacionesSerias(page)).toEqual([]);

    // Volver y cerrar: la ventana de actividad no toca la cadena.
    await dialogoActividad.getByTestId('actividad-anterior').click();
    await expect(dialogoActividad.getByTestId('pagina-actividad')).toHaveText('1–200 de 201');
    await dialogoActividad.getByTestId('btn-cerrar-historial').click();
    await expect(dialogoActividad).toHaveCount(0);
    await expect(page.getByTestId('toggle-actividad')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('toggle-cadena')).toHaveAttribute('aria-expanded', 'false');

    // Invariantes de red del flujo de lectura.
    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
  });
});

/**
 * Cerrar el bucle del error de análisis sin red ni credenciales reales. Se responden
 * `reportes`, `decisiones`, `analisis` y `analisis_etapas` con fixtures sintéticos antes de
 * interceptar; toda escritura sigue bloqueada y registrada.
 */
const RESPUESTAS_MUTABLES = RESPUESTAS as unknown as Record<string, unknown[]>;

interface FixtureErrorAnalisis {
  readonly recurrente: boolean;
}

function respuestasErrorAnalisis({ recurrente }: FixtureErrorAnalisis): Record<string, unknown[]> {
  return {
    reportes: [
      {
        id: REPORTE,
        autor_id: AUTOR,
        numero_expediente: EXPEDIENTE,
        estado: 'error_analisis',
        estado_cambiado_en: '2026-09-14T15:20:00Z',
        recibido_en: '2026-09-14T15:00:00Z',
        capturado_en: '2026-09-14T14:59:30Z',
        tipo_vehiculo_declarado: 'carro',
        origen_captura: 'live',
        precision_gps_m: 12,
        score_vigente_id: SCORE,
        duplicado_de: null,
        ciudades: { nombre: 'Medellín' },
      },
    ],
    decisiones: recurrente
      ? [
          {
            id: '0e2e0000-0000-4000-8000-000000000701',
            accion: 'devolver',
            categoria_motivo: 'datos_incompletos',
            codigo_confirmado: null,
            literal_confirmado: null,
            motivo: 'Devolución sintética previa al reanálisis fallido.',
            creado_en: '2026-09-14T15:05:00Z',
            via: 'api',
          },
        ]
      : [],
    analisis: [
      {
        id: '0e2e0000-0000-4000-8000-000000000601',
        version: recurrente ? 2 : 1,
        intento: 3,
        max_intentos: 3,
        estado: recurrente ? 'incompleto' : 'fallido',
        duracion_ms: null,
        pipeline_version: 'v10',
        error_codigo: 'senal_bloqueante_no_calculable',
        origen_dato: 'real',
        creado_en: '2026-09-14T15:05:05Z',
        finalizado_en: '2026-09-14T15:12:00Z',
      },
    ],
    analisis_etapas: [
      { orden: 1, etapa: 'integridad', estado: 'ok', duracion_ms: 12, motivo_omision: null, error: null },
      { orden: 2, etapa: 'splicing', estado: 'fallido', duracion_ms: 4, motivo_omision: null, error: 'detalle técnico crudo que no debe verse' },
    ],
  };
}

async function conRespuestas<T>(overrides: Record<string, unknown[]>, cuerpo: () => Promise<T>): Promise<T> {
  const previos: Record<string, unknown[]> = {};
  for (const clave of Object.keys(overrides)) previos[clave] = RESPUESTAS_MUTABLES[clave] ?? [];
  Object.assign(RESPUESTAS_MUTABLES, overrides);
  try {
    return await cuerpo();
  } finally {
    Object.assign(RESPUESTAS_MUTABLES, previos);
  }
}

test.describe('expediente sin evaluación vigente o con error de análisis (E15, lotes 98/100)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env (la clave del almacenamiento de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  async function abrir(page: Page): Promise<Registro> {
    const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica())] as const);
    const registro = await interceptar(page);
    await page.goto(`/backoffice/${REPORTE}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
    return registro;
  }

  test('reanálisis fallido tras devolución: solo Rechazar, sin score card, con resumen legible y eje claro/oscuro', async ({ page }) => {
    test.setTimeout(120_000);
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

    await conRespuestas(respuestasErrorAnalisis({ recurrente: true }), async () => {
      const registro = await abrir(page);

      // La única salida es Rechazar; las otras tres quedan bloqueadas.
      await expect(page.getByTestId('btn-rechazar')).toBeEnabled();
      await expect(page.getByTestId('btn-aprobar')).toBeDisabled();
      await expect(page.getByTestId('btn-devolver')).toBeDisabled();
      await expect(page.getByTestId('btn-duplicado')).toBeDisabled();

      // El score histórico no aparenta ser el resultado actual.
      await page.locator('#exp-score').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('aviso-score-historico')).toBeVisible();
      await expect(page.getByTestId('aviso-score-historico')).toContainText('Score de una corrida anterior');
      await expect(page.getByTestId('score-card')).toHaveCount(0);

      // Resumen del fallo: corrida v2, código y finalización; sin diagnóstico bruto.
      await page.locator('#exp-analisis').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('traza-corrida')).toContainText('Análisis actual');
      await expect(page.getByTestId('traza-corrida')).toContainText('Versión 2');
      await expect(page.getByTestId('traza-corrida')).toContainText('senal_bloqueante_no_calculable');
      await expect(page.getByTestId('traza-finalizado')).not.toHaveText('');
      // El aviso de fallo conserva presencia propia y queda por encima de la fecha (nivel menor).
      const avisoFallo = page.getByTestId('traza-corrida').locator('.error');
      await expect(avisoFallo).toBeVisible();
      const cajaAviso = await avisoFallo.boundingBox();
      const cajaFecha = await page.getByTestId('traza-finalizado').boundingBox();
      expect(cajaAviso!.y).toBeLessThan(cajaFecha!.y);
      await expect(page.locator('#exp-analisis')).not.toContainText('detalle técnico crudo');

      // El formulario de rechazo se completa sin score y sin enviar.
      await page.getByTestId('btn-rechazar').click();
      const categoria = page.getByTestId('select-categoria');
      await expect(categoria.locator('option')).toHaveCount(3);
      await expect(categoria.locator('option')).toHaveText(['Elige una categoría', 'Evidencia insuficiente', 'Otro']);
      await categoria.selectOption('evidencia_insuficiente');
      await page.getByTestId('input-motivo').fill('No fue posible verificar el expediente tras el reanálisis fallido.');
      await expect(page.getByTestId('btn-registrar-decision')).toBeEnabled();

      expect(errores).toEqual([]);
      await emularEsquema(page, 'light');
      expect(await violacionesSerias(page)).toEqual([]);
      await emularEsquema(page, 'dark');
      expect(await violacionesSerias(page)).toEqual([]);

      expect(registro.escrituras).toEqual([]);
      expect(registro.storageNoPermitido).toEqual([]);
      expect(registro.authRed).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });

  test('primer error de análisis: solo Devolver; Rechazar no abre formulario ni escribe', async ({ page }) => {
    await conRespuestas(respuestasErrorAnalisis({ recurrente: false }), async () => {
      const registro = await abrir(page);

      await expect(page.getByTestId('btn-devolver')).toBeEnabled();
      await expect(page.getByTestId('btn-rechazar')).toBeDisabled();
      await expect(page.getByTestId('btn-aprobar')).toBeDisabled();
      await expect(page.getByTestId('btn-duplicado')).toBeDisabled();

      await page.getByTestId('btn-rechazar').click({ force: true });
      await expect(page.getByTestId('formulario-decision')).toHaveCount(0);

      expect(registro.escrituras).toEqual([]);
      expect(registro.storageNoPermitido).toEqual([]);
      expect(registro.authRed).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });

  test('en revisión sin evaluación: Rechazar ofrece las dos categorías y habilita el registro sin escribir', async ({ page }) => {
    test.setTimeout(120_000);
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

    const reporte = (RESPUESTAS['reportes'] as Record<string, unknown>[])[0]!;
    await conRespuestas({ reportes: [{ ...reporte, score_vigente_id: null }], scores: [] }, async () => {
      const registro = await abrir(page);

      // El aviso deja de afirmar que la única salida es devolver.
      await page.locator('#exp-score').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('aviso-sin-score')).toBeVisible();
      await expect(page.getByTestId('aviso-sin-score')).toContainText('Sin evaluación vigente');
      await expect(page.getByTestId('aviso-sin-score')).not.toContainText('Solo se puede devolver');

      // Rechazar sigue siendo una acción de en_revision y el formulario se completa sin score.
      await expect(page.getByTestId('btn-rechazar')).toBeEnabled();
      await page.getByTestId('btn-rechazar').click();
      const categoria = page.getByTestId('select-categoria');
      await expect(categoria.locator('option')).toHaveCount(3);
      await expect(categoria.locator('option')).toHaveText(['Elige una categoría', 'Evidencia insuficiente', 'Otro']);
      await expect(page.getByTestId('btn-registrar-decision')).toBeDisabled();
      await categoria.selectOption('evidencia_insuficiente');
      await page.getByTestId('input-motivo').fill('El análisis no produjo una evaluación oficial para este expediente.');
      await expect(page.getByTestId('btn-registrar-decision')).toBeEnabled();

      expect(errores).toEqual([]);
      await emularEsquema(page, 'light');
      expect(await violacionesSerias(page)).toEqual([]);
      await emularEsquema(page, 'dark');
      expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
      expect(await violacionesSerias(page)).toEqual([]);

      expect(registro.escrituras).toEqual([]);
      expect(registro.storageNoPermitido).toEqual([]);
      expect(registro.authRed).toEqual([]);
      expect(registro.sinFixture).toEqual([]);
    });
  });
});
