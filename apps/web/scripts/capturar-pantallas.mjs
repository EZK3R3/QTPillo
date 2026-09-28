#!/usr/bin/env node
/**
 * Capturas reales para `screenshots` del manifest (diálogo de instalación enriquecido de Chromium).
 * Sirve `dist/web/browser` con `scripts/servir-dist.mjs` (127.0.0.1, cabeceras de hosting), abre la
 * portada con Playwright headless en tema claro y escribe:
 *   - public/capturas/portada-movil.png  1080×1920 (360×640 CSS a 3×, form_factor narrow)
 *   - public/capturas/escritorio.png     1920×1080 (form_factor wide)
 * Cada PNG se recomprime con paleta (sharp) hasta quedar ≤ 300 kB; el script termina con exit 1 si
 * una captura no tiene las dimensiones exactas o no cabe en el límite.
 *
 * Solo se permiten peticiones a 127.0.0.1 (la app y sus fuentes, servidas desde el propio origen): Supabase, la API y
 * cualquier otro host se cortan, así que la captura no depende del remoto ni contiene datos. Service workers
 * bloqueados.
 *
 * Uso (tras `pnpm --filter web build`): pnpm --filter web capturas [--puerto 4330]
 * Después hay que volver a construir para que dist incluya las capturas nuevas.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import sharp from 'sharp';

const RAIZ_WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SALIDA = join(RAIZ_WEB, 'public', 'capturas');
export const LIMITE_BYTES = 300 * 1024;

export const CAPTURAS = [
  {
    archivo: 'portada-movil.png',
    ancho: 1080,
    alto: 1920,
    contexto: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  },
  {
    archivo: 'escritorio.png',
    ancho: 1920,
    alto: 1080,
    contexto: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
  },
];

const HOSTS_PERMITIDOS = new Set(['127.0.0.1']);

/**
 * Decisión sobre la medición anónima sembrada en cada contexto (`PreferenciasPrivacidadService`, esquema 1): con ella la
 * franja de privacidad no aparece. «Solo lo necesario» vale con cualquier versión de la política.
 */
export const DECISION_PRIVACIDAD = {
  clave: 'qtpillo.privacidad',
  valor: JSON.stringify({ esquema: 1, version_politica: '1.0', decidido_en: '2026-09-27T00:00:00.000Z', medicion: false }),
};

/** Recomprime con paleta bajando la calidad hasta caber en el límite. */
export async function comprimir(png, limite = LIMITE_BYTES) {
  for (const calidad of [100, 90, 80, 70, 60, 50]) {
    const salida = await sharp(png).png({ palette: true, quality: calidad, compressionLevel: 9, effort: 10 }).toBuffer();
    if (salida.length <= limite) return salida;
  }
  return null;
}

function levantarServidor(puerto) {
  return new Promise((resolver, rechazar) => {
    const hijo = spawn(process.execPath, [join(RAIZ_WEB, 'scripts', 'servir-dist.mjs'), '--puerto', String(puerto)], {
      cwd: RAIZ_WEB,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    hijo.once('exit', (codigo) => rechazar(new Error(`servir-dist terminó con código ${codigo}`)));
    hijo.stdout.on('data', (dato) => {
      if (String(dato).includes('servir-dist:')) resolver(hijo);
    });
  });
}

async function principal() {
  const argumentos = process.argv.slice(2);
  const indicePuerto = argumentos.indexOf('--puerto');
  const puerto = Number(indicePuerto >= 0 ? argumentos[indicePuerto + 1] : 4330);
  if (!existsSync(join(RAIZ_WEB, 'dist', 'web', 'browser', 'index.html'))) {
    console.error('capturar-pantallas: falta dist/web/browser; ejecuta antes pnpm --filter web build');
    process.exit(1);
  }
  mkdirSync(SALIDA, { recursive: true });

  const servidor = await levantarServidor(puerto);
  const navegador = await chromium.launch();
  let fallos = 0;
  try {
    for (const c of CAPTURAS) {
      const contexto = await navegador.newContext({
        ...c.contexto,
        colorScheme: 'light',
        reducedMotion: 'reduce',
        locale: 'es-CO',
        timezoneId: 'America/Bogota',
        serviceWorkers: 'block',
      });
      await contexto.route('**/*', (ruta) => {
        const host = new URL(ruta.request().url()).hostname;
        return HOSTS_PERMITIDOS.has(host) ? ruta.continue() : ruta.abort();
      });
      // La captura muestra la portada, no la franja de privacidad: se siembra una decisión («Solo lo necesario»).
      await contexto.addInitScript((decision) => localStorage.setItem(decision.clave, decision.valor), DECISION_PRIVACIDAD);
      const pagina = await contexto.newPage();
      await pagina.goto(`http://127.0.0.1:${puerto}/`, { waitUntil: 'networkidle' });
      await pagina.getByTestId('pantalla-inicio').waitFor();
      await pagina.evaluate(() => document.fonts.ready);
      const png = await pagina.screenshot({ type: 'png' });
      await contexto.close();

      const final = await comprimir(png);
      if (!final) {
        console.error(`capturar-pantallas: ${c.archivo} no cabe en ${LIMITE_BYTES} bytes ni con paleta`);
        fallos += 1;
        continue;
      }
      const { width, height } = await sharp(final).metadata();
      if (width !== c.ancho || height !== c.alto) {
        console.error(`capturar-pantallas: ${c.archivo} mide ${width}×${height}, se esperaba ${c.ancho}×${c.alto}`);
        fallos += 1;
        continue;
      }
      writeFileSync(join(SALIDA, c.archivo), final);
      console.log(`capturar-pantallas: ${c.archivo} ${width}×${height} (${final.length} bytes)`);
    }
  } finally {
    await navegador.close();
    servidor.kill();
  }
  if (fallos > 0) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await principal();
}
