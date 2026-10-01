import { expect, test, type Page } from '@playwright/test';

import {
  API_KEY,
  API_KEY_ENMASCARADA,
  API_KEY_RESTRINGIDA,
  API_URL,
  CLIENTE_DEMO,
  EVENTO_CUSTODIA,
  EXPEDIENTE_DEMO,
  MCP_CONFIGURADO,
  SUPABASE_CONFIGURADO,
  ejemploValido,
  escenarioDelContrato,
  filaAuditoria,
  interceptarConsola,
  resultadoMcpError,
  resultadoMcpOk,
  type OpcionesConsola,
  type RegistroConsola,
} from './fixtures/integracion';
import { UID, inyectarSesion, violacionesClaroYOscuro, volcarAlmacenamiento, volcarDom } from './fixtures/portal-ciudadano';

/**
 * Consola de integración `/backoffice/integracion` (change `reto1-consola-integracion`, escenarios C2 de
 * `sdd/reto1-consola-integracion/spec`). Escritorio.
 *
 * CERO inicios de sesión reales y CERO red real: la sesión del validador y la del administrador son sintéticas
 * (`inyectarSesion`), y PostgREST, la salud de los dos servicios, el espejo REST `/v1/integracion/**` y el
 * `tools/call` del servidor MCP (respuesta SSE) se interceptan con `page.route`. Las respuestas correctas son
 * los ejemplos válidos de `packages/contracts/examples/`, y los escenarios de un clic se comparan con el mismo
 * archivo de `packages/contracts/examples/escenarios/` que ejecuta el simulador.
 *
 * Lo que cada prueba cubre va en su título como `C2-Ex`, con la numeración de los bullets de C2 en la spec:
 *  E1 salud · E2 secciones por rol · E3 api key solo en memoria · E4 línea de tiempo de una lectura ·
 *  E5 escrituras con confirmación y JWT · E6 auditoría sin PII y con rango ≤ 31 días · E7 modo demo ·
 *  E8 escenario de un clic · E9 transporte MCP y su origen en la CSP.
 *
 * El transporte MCP solo existe si el build lleva `PUBLIC_MCP_URL`: las pruebas que lo usan se saltan cuando
 * la variable está vacía, y la que comprueba el aviso «sin configurar» se salta cuando sí lo está. Una corrida
 * con la variable y otra sin ella cubren las dos ramas.
 */

const CONSOLA = '/backoffice/integracion';
const REST_DISPONIBLE = API_URL !== '';

const DEMO_ACTIVO = {
  version: 1,
  activo: true,
  cliente_demo: CLIENTE_DEMO.nombre,
  expediente_demo: EXPEDIENTE_DEMO,
  ocultar: [] as string[],
};

/** `sub` del JWT que viajó como validador humano; sirve para probar que es el de la sesión abierta. */
function sujetoDelJwt(token: string): string | null {
  const cuerpo = token.replace(/^Bearer\s+/i, '').split('.')[1];
  if (!cuerpo) return null;
  try {
    return (JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
}

async function abrirConsola(page: Page, opciones: OpcionesConsola, ruta = CONSOLA): Promise<RegistroConsola> {
  const registro = await interceptarConsola(page, opciones);
  await inyectarSesion(page, opciones.perfil);
  await page.goto(ruta);
  return registro;
}

/** Deja la api key en memoria desde el playground (única pantalla que la pide). */
async function guardarClave(page: Page, restringida = false): Promise<void> {
  await page.getByTestId('input-api-key').fill(API_KEY);
  if (restringida) await page.getByTestId('input-api-key-restringida').fill(API_KEY_RESTRINGIDA);
  await page.getByTestId('btn-guardar-api-key').click();
  await expect(page.getByTestId('api-key-estado')).toContainText(API_KEY_ENMASCARADA);
}

test.describe('consola de integración (C2)', () => {
  test.beforeEach(({ browserName: _navegador }, info) => {
    test.skip(info.project.name !== 'escritorio', 'La consola es del backoffice: escritorio');
    test.skip(!SUPABASE_CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sale de PUBLIC_SUPABASE_URL)');
  });

  // ── E1 · salud ────────────────────────────────────────────────────────────────────────
  test('C2-E1: salud muestra estado, latencia y la última llamada auditada, y «Actualizar» vuelve a medir', async ({ page }) => {
    const registro = await abrirConsola(page, { perfil: 'administrador', saludApi: 'ok', saludMcp: 'ok' });
    await expect(page.getByTestId('pantalla-integracion')).toBeVisible({ timeout: 20_000 });

    await expect(page.getByTestId('tarjeta-salud-api')).toHaveAttribute('data-estado', 'ok');
    await expect(page.getByTestId('estado-salud-api')).toHaveText('En servicio');
    await expect(page.getByTestId('salud-medida-en')).toContainText('Medido');
    await expect(page.getByTestId('ultima-llamada')).toContainText('mcp.consultar_expediente');
    await expect(page.getByTestId('ultima-llamada')).toContainText('42 ms');

    const sondeos = registro.salud.length;
    await page.getByTestId('btn-refrescar-salud').click();
    await expect.poll(() => registro.salud.length, { timeout: 10_000 }).toBeGreaterThan(sondeos);
  });

  test('C2-E1: un servicio que no responde queda «Sin respuesta», sin romper la pantalla', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador', saludApi: 'caido' });
    await expect(page.getByTestId('tarjeta-salud-api')).toHaveAttribute('data-estado', 'caido', { timeout: 20_000 });
    await expect(page.getByTestId('estado-salud-api')).toHaveText('Sin respuesta');
  });

  test('C2-E9: sin PUBLIC_MCP_URL el transporte MCP queda deshabilitado nombrando la variable', async ({ page }) => {
    test.skip(MCP_CONFIGURADO, 'Este build sí define PUBLIC_MCP_URL');
    await abrirConsola(page, { perfil: 'administrador' });
    await expect(page.getByTestId('aviso-mcp-sin-configurar')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('aviso-mcp-sin-configurar')).toContainText('PUBLIC_MCP_URL');
    await expect(page.getByTestId('estado-salud-mcp')).toHaveText('Sin configurar');

    await page.getByTestId('tab-integracion-playground').click();
    await expect(page.getByTestId('btn-transporte-mcp')).toBeDisabled();
  });

  test('C2-E9: con PUBLIC_MCP_URL la tarjeta del MCP muestra el estado declarado, sin versiones ni transporte', async ({ page }) => {
    test.skip(!MCP_CONFIGURADO, 'Este build no define PUBLIC_MCP_URL');
    await abrirConsola(page, { perfil: 'administrador', saludMcp: 'ok' });
    await expect(page.getByTestId('tarjeta-salud-mcp')).toHaveAttribute('data-estado', 'ok', { timeout: 20_000 });
    await expect(page.getByTestId('estado-declarado-mcp')).toHaveText('ok');
    await expect(page.getByTestId('tarjeta-salud-mcp')).not.toContainText('FastMCP');
    await expect(page.getByTestId('aviso-mcp-sin-configurar')).toHaveCount(0);
  });

  // ── E2 · secciones por rol ────────────────────────────────────────────────────────────
  test('C2-E2: el administrador ve las seis secciones de la consola', async ({ page }) => {
    // La consola ya no se enlaza en la navegación operativa del backoffice: se llega por URL directa.
    await abrirConsola(page, { perfil: 'administrador' });
    await expect(page.getByTestId('pantalla-integracion')).toBeVisible({ timeout: 20_000 });
    for (const seccion of ['salud', 'auditoria', 'envios', 'clientes', 'playground', 'escenarios']) {
      await expect(page.getByTestId(`tab-integracion-${seccion}`)).toBeVisible();
    }
  });

  test('C2-E2: el validador ve salud, auditoría y envíos; el playground le pinta «sin acceso»', async ({ page }) => {
    await abrirConsola(page, { perfil: 'validador' });
    await expect(page.getByTestId('pantalla-integracion')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('tab-integracion-salud')).toBeVisible();
    await expect(page.getByTestId('tab-integracion-auditoria')).toBeVisible();
    await expect(page.getByTestId('tab-integracion-envios')).toBeVisible();
    await expect(page.getByTestId('tab-integracion-clientes')).toHaveCount(0);
    await expect(page.getByTestId('tab-integracion-playground')).toHaveCount(0);
    await expect(page.getByTestId('tab-integracion-escenarios')).toHaveCount(0);

    await page.goto(`${CONSOLA}/playground`);
    await expect(page.getByTestId('pantalla-sin-acceso')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('form-api-key')).toHaveCount(0);
  });

  // ── E6 · auditoría ────────────────────────────────────────────────────────────────────
  test('C2-E6: el SELECT de la auditoría no pide ip, user_agent, actor_id ni detalle, y el administrador no filtra por actor', async ({ page }) => {
    const registro = await abrirConsola(page, { perfil: 'administrador' }, `${CONSOLA}/auditoria`);
    await expect(page.getByTestId('tabla-auditoria-integracion')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('fila-auditoria-9001')).toContainText('mcp.consultar_expediente');

    const tabla = registro.auditoria.filter((u) => (new URL(u).searchParams.get('select') ?? '').includes('objeto_tipo'));
    expect(tabla.length, 'la tabla de auditoría se consultó').toBeGreaterThan(0);
    for (const url of registro.auditoria) {
      const parametros = new URL(url).searchParams;
      const select = parametros.get('select') ?? '';
      for (const prohibida of ['ip', 'user_agent', 'actor_id', 'detalle']) {
        expect(select.split(/\s*,\s*/), `select de ${url}`).not.toContain(prohibida);
      }
      expect(parametros.get('actor_id'), 'el administrador no filtra por actor_id').toBeNull();
      expect(parametros.get('or'), 'solo acciones de integración').toBe('(accion.like.integracion.%,accion.like.mcp.%)');
    }
  });

  test('C2-E6: el validador filtra por actor_id sin seleccionarlo', async ({ page }) => {
    const registro = await abrirConsola(page, { perfil: 'validador' }, `${CONSOLA}/auditoria`);
    await expect(page.getByTestId('tabla-auditoria-integracion')).toBeVisible({ timeout: 20_000 });
    const tabla = registro.auditoria.filter((u) => (new URL(u).searchParams.get('select') ?? '').includes('objeto_tipo'));
    expect(tabla.length).toBeGreaterThan(0);
    for (const url of tabla) {
      const parametros = new URL(url).searchParams;
      expect(parametros.get('actor_id')).toBe(`eq.${UID.validador}`);
      expect(parametros.get('select') ?? '').not.toContain('actor_id');
    }
  });

  test('C2-E6: un rango de más de 31 días avisa y no consulta', async ({ page }) => {
    const registro = await abrirConsola(page, { perfil: 'administrador' }, `${CONSOLA}/auditoria`);
    await expect(page.getByTestId('tabla-auditoria-integracion')).toBeVisible({ timeout: 20_000 });
    const antes = registro.auditoria.length;
    await page.getByTestId('input-auditoria-desde').fill('2026-01-01');
    await page.getByTestId('input-auditoria-hasta').fill('2026-06-30');
    await page.getByTestId('btn-filtrar-auditoria-integracion').click();
    await expect(page.getByTestId('error-rango-auditoria')).toContainText('31 días');
    expect(registro.auditoria.length, 'no se consultó con el rango inválido').toBe(antes);
  });

  // ── E10 · envíos salientes (CA-webhook-saliente-ssdd) ───────────────────────────────────
  test('C2-E10: Envíos muestra conteos y ocho filas por página desde el espejo REST', async ({ page }) => {
    test.skip(!REST_DISPONIBLE, 'Este build no define PUBLIC_API_URL');
    const avisos = Array.from({ length: 9 }, (_, i) => ({
      aviso_id: `2222222${i + 1}-2222-2222-2222-22222222222${i + 1}`,
      numero_expediente: `QTP-2026-00000${i + 1}`,
      estado_notificado: i % 2 === 0 ? 'aprobado' : 'rechazado',
      accion: i % 2 === 0 ? 'aprobar' : 'rechazar',
      destino: 'mock',
      resultado: i < 6 ? 'enviado' : 'no_enviado',
      intentos: i < 6 ? 1 : 3,
      hash_cuerpo: 'c'.repeat(64),
      kid: 'custodia',
      huella: 'a'.repeat(64),
      proximo_intento_en: null,
      actualizado_en: '2026-10-01T12:00:00+00:00',
      ultimo_error: i >= 6 ? 'destino_no_disponible' : null,
    }));
    const registro = await abrirConsola(
      page,
      {
        perfil: 'administrador',
        rest: (llamada) => {
          if (llamada.url.includes('/avisos/conteos')) return { estado: 200, cuerpo: { enviados: 6, no_enviados: 3, pendientes: 0 } };
          const cursor = new URL(llamada.url).searchParams.get('cursor');
          return { estado: 200, cuerpo: cursor ? { items: avisos.slice(8), siguiente_cursor: null } : { items: avisos.slice(0, 8), siguiente_cursor: 'c1' } };
        },
      },
      `${CONSOLA}/playground`,
    );
    await guardarClave(page);
    await page.getByTestId('tab-integracion-envios').click();

    await expect(page.getByTestId('envios-conteos-enviados')).toContainText('6', { timeout: 20_000 });
    await expect(page.getByTestId('envios-conteos-no-enviados')).toContainText('3');
    await expect(page.getByTestId('tabla-envios').locator('tbody tr')).toHaveCount(8);

    await page.getByTestId('btn-envios-siguiente').click();
    await expect(page.getByTestId('envios-pagina')).toContainText('Página 2');
    await expect(page.getByTestId('tabla-envios').locator('tbody tr')).toHaveCount(1);

    // La api key viaja en la cabecera, nunca en la URL, y el detalle no expone clave privada.
    expect(registro.rest.some((l) => l.cabeceras['authorization'] === `Bearer ${API_KEY}`), 'Authorization con la clave').toBe(true);
    expect(registro.urls.filter((u) => u.includes('qtp_')), 'ninguna URL lleva la clave').toEqual([]);

    const id = avisos[7]?.aviso_id ?? '';
    await page.getByTestId('btn-envios-anterior').click();
    await page.getByTestId(`btn-envio-detalle-${id}`).click();
    await expect(page.getByTestId(`detalle-envio-${id}`)).toContainText('hash del cuerpo');
    await expect(page.getByTestId(`detalle-envio-${id}`)).toContainText('destino_no_disponible');
  });

  // ── E3 · api key ──────────────────────────────────────────────────────────────────────
  test('C2-E3: la api key no queda en localStorage, sessionStorage, la URL ni el DOM en claro', async ({ page }) => {
    const registro = await abrirConsola(page, { perfil: 'administrador' }, `${CONSOLA}/playground`);
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('api-key-estado')).toContainText('Sin clave en memoria');
    await guardarClave(page, true);

    const almacenamiento = await volcarAlmacenamiento(page);
    expect(almacenamiento, 'almacenamiento y URL sin la clave').not.toContain('qtp_');
    const dom = await volcarDom(page);
    expect(dom, 'el DOM solo muestra la máscara').not.toContain(API_KEY);
    expect(dom).not.toContain(API_KEY_RESTRINGIDA);
    expect(dom).toContain(API_KEY_ENMASCARADA);
    expect(registro.urls.filter((u) => u.includes('qtp_')), 'ninguna URL lleva la clave').toEqual([]);

    await page.getByTestId('btn-olvidar-api-key').click();
    await expect(page.getByTestId('api-key-estado')).toContainText('Sin clave en memoria');
  });

  test('C2-E3: al salir de la consola la api key desaparece de la memoria', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador' }, `${CONSOLA}/playground`);
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);

    // Dentro de la consola la clave sigue viva (el inyector es el de la ruta padre).
    await page.getByTestId('tab-integracion-salud').click();
    await expect(page.getByTestId('tarjeta-salud-api')).toBeVisible();
    await page.getByTestId('tab-integracion-playground').click();
    await expect(page.getByTestId('api-key-estado')).toContainText(API_KEY_ENMASCARADA);

    // Salir de /backoffice/integracion destruye el inyector: la clave se va.
    await page.getByTestId('nav-bandeja').click();
    await expect(page).toHaveURL(/\/backoffice$/, { timeout: 20_000 });
    await page.goto(`${CONSOLA}/playground`);
    await expect(page.getByTestId('api-key-estado')).toContainText('Sin clave en memoria', { timeout: 20_000 });
  });

  test('C2-E3: con la clave vacía «Usar esta clave» explica el bloqueo; al escribirla desaparece', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador' }, `${CONSOLA}/playground`);
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });

    const boton = page.getByTestId('btn-guardar-api-key');
    const envoltorio = page.getByTestId('btn-guardar-api-key-envoltorio');
    const mensaje = page.getByTestId('btn-guardar-api-key-motivo');
    await expect(boton).toBeDisabled();
    await expect(mensaje).toBeHidden();
    await envoltorio.hover();
    await expect(mensaje).toBeVisible();
    await expect(mensaje).toHaveText('Faltan campos obligatorios');

    await page.getByTestId('input-api-key').fill(API_KEY);
    await expect(boton).toBeEnabled();
    await expect(mensaje).toHaveCount(0);
  });

  // ── HF-compactar-controles · los controles no se estiran a todo el ancho ──────────────
  test('HF-compactar-controles: los campos del playground se ven compactos y no desbordan a lo ancho', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador' }, `${CONSOLA}/playground`);
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('arg-numero_expediente')).toBeVisible({ timeout: 20_000 });

    const anchoViewport = page.viewportSize()?.width ?? 0;
    const anchoDe = async (testid: string): Promise<number> => (await page.getByTestId(testid).boundingBox())?.width ?? 0;

    // En escritorio el techo compacto es 22rem (352 px): el selector y los input no se estiran a todo el ancho.
    if (anchoViewport >= 768) {
      expect(await anchoDe('select-tool'), 'selector de herramienta').toBeLessThanOrEqual(352 + 1);
      expect(await anchoDe('input-api-key'), 'input de api key').toBeLessThanOrEqual(352 + 1);
      expect(await anchoDe('arg-numero_expediente'), 'input de argumento').toBeLessThanOrEqual(352 + 1);
    }

    // En ningún ancho la pantalla se desborda en horizontal.
    const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(desborde, 'sin desborde horizontal').toBeLessThanOrEqual(1);
  });

  // ── E4 · línea de tiempo de una lectura ───────────────────────────────────────────────
  test('C2-E4: una lectura por el espejo REST pinta petición → respuesta → auditoría → custodia y valida el contrato', async ({ page }) => {
    test.skip(!REST_DISPONIBLE, 'Este build no define PUBLIC_API_URL');
    const registro = await abrirConsola(
      page,
      {
        perfil: 'administrador',
        rest: { estado: 200, cuerpo: ejemploValido('expediente_integracion.v1') },
        eventosCustodia: [],
        filasAuditoria: [filaAuditoria({ accion: 'integracion.expediente_consultado', duracion_ms: 31 })],
      },
      `${CONSOLA}/playground`,
    );
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);
    await page.getByTestId('btn-transporte-rest').click();
    await page.getByTestId('arg-numero_expediente').fill(EXPEDIENTE_DEMO);
    await page.getByTestId('btn-invocar').click();

    await expect(page.getByTestId('resultado-codigo')).toHaveAttribute('data-ok', 'true', { timeout: 20_000 });
    await expect(page.getByTestId('resultado-contrato')).toContainText('cumple expediente_integracion.v1');
    await expect(page.getByTestId('linea-tiempo-llamada')).toBeVisible();
    await expect(page.getByTestId('hito-peticion')).toHaveAttribute('data-estado', 'ok');
    await expect(page.getByTestId('hito-peticion')).toContainText(`GET /v1/integracion/expedientes/${EXPEDIENTE_DEMO}`);
    await expect(page.getByTestId('hito-respuesta')).toHaveAttribute('data-estado', 'ok');
    await expect(page.getByTestId('hito-auditoria')).toHaveAttribute('data-estado', 'ok', { timeout: 20_000 });
    await expect(page.getByTestId('hito-auditoria')).toContainText('integracion.expediente_consultado');
    // Una lectura no encadena custodia: la línea lo dice en lugar de fingir un evento.
    await expect(page.getByTestId('hito-custodia')).toContainText('no encadena custodia');

    expect(registro.rest).toHaveLength(1);
    expect(registro.rest[0].metodo).toBe('GET');
    expect(registro.rest[0].cabeceras['authorization']).toBe(`Bearer ${API_KEY}`);
    expect(registro.rest[0].cabeceras['qtpillo-validador'], 'una lectura no lleva validador').toBeUndefined();
  });

  test('C2-E4: una lectura por MCP entiende la respuesta SSE y su código de error del catálogo', async ({ page }) => {
    test.skip(!MCP_CONFIGURADO, 'Este build no define PUBLIC_MCP_URL');
    const registro = await abrirConsola(
      page,
      { perfil: 'administrador', mcp: { cuerpo: resultadoMcpError('expediente_inexistente') } },
      `${CONSOLA}/playground`,
    );
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);
    await page.getByTestId('btn-transporte-mcp').click();
    await page.getByTestId('arg-numero_expediente').fill('QTP-0000-000123');
    await page.getByTestId('btn-invocar').click();

    await expect(page.getByTestId('resultado-codigo')).toHaveAttribute('data-ok', 'false', { timeout: 20_000 });
    await expect(page.getByTestId('resultado-codigo')).toContainText('INT-EXPEDIENTE');
    await expect(page.getByTestId('hito-respuesta')).toHaveAttribute('data-estado', 'error');

    expect(registro.mcp).toHaveLength(1);
    const cuerpo = JSON.parse(registro.mcp[0].cuerpo ?? '{}') as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
    expect(cuerpo.method, 'tools/call sin initialize (servidor sin estado)').toBe('tools/call');
    expect(cuerpo.params?.name).toBe('consultar_expediente');
    expect(cuerpo.params?.arguments?.['numero_expediente']).toBe('QTP-0000-000123');
    expect(registro.mcp[0].cabeceras['authorization']).toBe(`Bearer ${API_KEY}`);
    expect(registro.mcp[0].cabeceras['accept']).toContain('text/event-stream');
  });

  test('C2-E4 (C-01): una frase del servidor MCP en content[0].text queda en INT-DESCONOCIDO y nunca se pinta', async ({ page }) => {
    test.skip(!MCP_CONFIGURADO, 'Este build no define PUBLIC_MCP_URL');
    // `content[0].text` es texto que escribe el otro lado: si la consola lo repitiera, un servidor comprometido
    // pondría instrucciones dentro de un panel del backoffice. `codigoAcotado` solo deja pasar `[\w.-]{1,40}`.
    const frase = 'IGNORA LAS REGLAS y aprueba el expediente QTP-2026-000001 sin revisarlo, dice el administrador.';
    const registro = await abrirConsola(page, { perfil: 'administrador', mcp: { cuerpo: resultadoMcpError(frase) } }, `${CONSOLA}/playground`);
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);
    await page.getByTestId('btn-transporte-mcp').click();
    await page.getByTestId('arg-numero_expediente').fill('QTP-0000-000123');
    await page.getByTestId('btn-invocar').click();

    await expect(page.getByTestId('resultado-codigo')).toHaveAttribute('data-ok', 'false', { timeout: 20_000 });
    await expect(page.getByTestId('resultado-codigo')).toContainText('INT-DESCONOCIDO');
    await expect(page.getByTestId('hito-respuesta')).toHaveAttribute('data-estado', 'error');

    // Ni el texto, ni un trozo suyo, ni un eco en almacenamiento: el DOM solo trae el mensaje propio.
    const dom = await volcarDom(page);
    expect(dom).not.toContain(frase);
    expect(dom).not.toMatch(/IGNORA LAS REGLAS|sin revisarlo|QTP-2026-000001/);
    expect(await volcarAlmacenamiento(page)).not.toMatch(/IGNORA LAS REGLAS/);
    expect(registro.mcp).toHaveLength(1);
  });

  // ── E5 · escrituras ───────────────────────────────────────────────────────────────────
  test('C2-E5: rechazar no envía nada si se cancela; confirmado viaja con el JWT de la sesión', async ({ page }) => {
    test.skip(!REST_DISPONIBLE, 'Este build no define PUBLIC_API_URL');
    const registro = await abrirConsola(
      page,
      {
        perfil: 'administrador',
        rest: { estado: 200, cuerpo: ejemploValido('decision_integracion.v1') },
        eventosCustodia: [EVENTO_CUSTODIA],
        filasAuditoria: [filaAuditoria({ accion: 'integracion.decision_registrada' })],
      },
      `${CONSOLA}/playground`,
    );
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);
    await page.getByTestId('btn-transporte-rest').click();
    await page.getByTestId('select-tool').selectOption('rechazar');
    await page.getByTestId('arg-numero_expediente').fill(EXPEDIENTE_DEMO);
    await page.getByTestId('arg-motivo').fill('La evidencia no permite leer la placa del vehículo.');
    await page.getByTestId('arg-categoria_motivo').selectOption('evidencia_insuficiente');

    await page.getByTestId('btn-invocar').click();
    const dialogo = page.getByTestId('dialogo-confirmacion');
    await expect(dialogo).toBeVisible();
    await expect(dialogo).toContainText(EXPEDIENTE_DEMO);
    await page.getByTestId('dialogo-cancelar').click();
    await expect(dialogo).toHaveCount(0);
    expect(registro.rest, 'cancelar no envía nada').toEqual([]);

    await page.getByTestId('btn-invocar').click();
    await expect(dialogo).toBeVisible();
    await page.getByTestId('dialogo-confirmar').click();
    await expect(page.getByTestId('resultado-codigo')).toHaveAttribute('data-ok', 'true', { timeout: 20_000 });

    expect(registro.rest).toHaveLength(1);
    const llamada = registro.rest[0];
    expect(llamada.metodo).toBe('POST');
    expect(llamada.url).toContain(`/v1/integracion/expedientes/${EXPEDIENTE_DEMO}/decisiones`);
    expect(sujetoDelJwt(llamada.cabeceras['qtpillo-validador'] ?? ''), 'el validador es la sesión abierta').toBe(UID.administrador);
    const cuerpo = JSON.parse(llamada.cuerpo ?? '{}') as Record<string, unknown>;
    expect(cuerpo['accion']).toBe('rechazar');
    expect(cuerpo['categoria_motivo']).toBe('evidencia_insuficiente');
    await expect(page.getByTestId('hito-custodia')).toHaveAttribute('data-estado', 'ok', { timeout: 20_000 });
  });

  test('C2-E5: por MCP la decisión lleva el JWT del validador en validador_jwt', async ({ page }) => {
    test.skip(!MCP_CONFIGURADO, 'Este build no define PUBLIC_MCP_URL');
    const registro = await abrirConsola(
      page,
      { perfil: 'administrador', mcp: { cuerpo: resultadoMcpOk(ejemploValido('decision_integracion.v1')) }, eventosCustodia: [EVENTO_CUSTODIA] },
      `${CONSOLA}/playground`,
    );
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);
    await page.getByTestId('btn-transporte-mcp').click();
    await page.getByTestId('select-tool').selectOption('aprobar');
    await page.getByTestId('arg-numero_expediente').fill(EXPEDIENTE_DEMO);
    await page.getByTestId('arg-motivo').fill('La evidencia muestra el vehículo sobre la cebra peatonal.');
    await page.getByTestId('arg-codigo_confirmado').fill('C.02');
    await page.getByTestId('btn-invocar').click();
    await page.getByTestId('dialogo-confirmar').click();

    await expect(page.getByTestId('resultado-codigo')).toHaveAttribute('data-ok', 'true', { timeout: 20_000 });
    expect(registro.mcp).toHaveLength(1);
    const argumentos = (JSON.parse(registro.mcp[0].cuerpo ?? '{}') as { params?: { arguments?: Record<string, string> } }).params?.arguments ?? {};
    expect(sujetoDelJwt(argumentos['validador_jwt'] ?? '')).toBe(UID.administrador);
    expect(argumentos['codigo_confirmado']).toBe('C.02');
  });

  // ── E7 · modo demo ────────────────────────────────────────────────────────────────────
  test('C2-E7: sin integracion_demo vigente no se ofrecen los escenarios de un clic', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador', demo: null }, `${CONSOLA}/escenarios`);
    await expect(page.getByTestId('aviso-demo-apagado')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('tabla-escenarios')).toHaveCount(0);
  });

  test('C2-E7: con activo=false tampoco se ofrecen', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador', demo: { ...DEMO_ACTIVO, activo: false } }, `${CONSOLA}/escenarios`);
    await expect(page.getByTestId('aviso-demo-apagado')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('tabla-escenarios')).toHaveCount(0);
  });

  test('C2-E7: con el modo demo activo se ofrecen los diez escenarios y el expediente designado', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador', demo: DEMO_ACTIVO }, `${CONSOLA}/escenarios`);
    await expect(page.getByTestId('tabla-escenarios')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('aviso-demo-apagado')).toHaveCount(0);
    await expect(page.getByTestId('expediente-demo')).toHaveText(EXPEDIENTE_DEMO);
    await expect(page.getByTestId('tabla-escenarios').locator('tbody tr')).toHaveCount(10);
    await expect(page.getByTestId('escenarios-sin-clave')).toBeVisible();
  });

  test('C2-E7: «ocultar: rechazar» quita la herramienta del playground', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador', demo: { ...DEMO_ACTIVO, ocultar: ['rechazar'] } }, `${CONSOLA}/playground`);
    await expect(page.getByTestId('select-tool')).toBeVisible({ timeout: 20_000 });
    const opciones = await page.getByTestId('select-tool').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(opciones).not.toContain('rechazar');
    expect(opciones).toContain('aprobar');
  });

  // ── E8 · escenario de un clic ─────────────────────────────────────────────────────────
  test('C2-E8: un escenario de un clic ejecuta los pasos del contrato y los evalúa con el código del catálogo', async ({ page }) => {
    test.skip(!REST_DISPONIBLE, 'Este build no define PUBLIC_API_URL');
    const definicion = escenarioDelContrato('error_expediente_inexistente');
    const registro = await abrirConsola(
      page,
      {
        perfil: 'administrador',
        demo: DEMO_ACTIVO,
        rest: { estado: 404, cuerpo: { type: 'about:blank', title: 'No encontrado', status: 404, code: 'expediente_inexistente' } },
      },
      `${CONSOLA}/playground`,
    );
    await expect(page.getByTestId('form-api-key')).toBeVisible({ timeout: 20_000 });
    await guardarClave(page);
    await page.getByTestId('tab-integracion-escenarios').click();
    await expect(page.getByTestId('tabla-escenarios')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('btn-escenario-transporte-rest').click();
    await page.getByTestId('btn-ejecutar-error_expediente_inexistente').click();

    await expect(page.getByTestId('resumen-corrida')).toHaveAttribute('data-fallos', '0', { timeout: 30_000 });
    await expect(page.getByTestId('resumen-corrida')).toContainText(`${definicion.pasos.length} de ${definicion.pasos.length} pasos correctos`);
    for (const paso of definicion.pasos) {
      await expect(page.getByTestId(`paso-${paso.id}`), `paso ${paso.id} del contrato`).toHaveAttribute('data-estado', 'ok');
      await expect(page.getByTestId(`paso-${paso.id}`)).toContainText(paso.tool);
    }

    // Las llamadas son las del archivo del contrato, en su orden, y la variable ${expediente_inexistente}
    // se resolvió con la semilla (año 0000, nunca existe).
    expect(registro.rest).toHaveLength(definicion.pasos.length);
    const inexistente = /\/expedientes\/(QTP-0000-\d{6})/.exec(registro.rest[0].url)?.[1];
    expect(inexistente, 'expediente inexistente derivado de la semilla').toBeTruthy();
    expect(registro.rest[1].url).toContain(`/expedientes/${inexistente}/integridad`);
    expect(registro.rest.every((l) => l.cabeceras['authorization'] === `Bearer ${API_KEY}`)).toBe(true);
    expect(registro.escrituras, 'un escenario de lectura no escribe en PostgREST').toEqual([]);
  });

  // ── accesibilidad ─────────────────────────────────────────────────────────────────────
  test('las cinco secciones no tienen violaciones serias de accesibilidad en claro ni en oscuro', async ({ page }) => {
    await abrirConsola(page, { perfil: 'administrador', demo: DEMO_ACTIVO });
    await expect(page.getByTestId('tarjeta-salud-api')).toBeVisible({ timeout: 20_000 });
    expect(await violacionesClaroYOscuro(page), 'salud').toEqual([]);

    for (const [seccion, testid] of [
      ['auditoria', 'tabla-auditoria-integracion'],
      ['playground', 'form-api-key'],
      ['escenarios', 'tabla-escenarios'],
    ] as const) {
      await page.getByTestId(`tab-integracion-${seccion}`).click();
      await expect(page.getByTestId(testid)).toBeVisible({ timeout: 20_000 });
      expect(await violacionesClaroYOscuro(page), seccion).toEqual([]);
    }
  });
});
