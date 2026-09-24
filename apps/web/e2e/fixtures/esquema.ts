import type { Page } from '@playwright/test';

/**
 * Emula `prefers-color-scheme` y espera a que no quede ninguna transición CSS en curso. Con la preferencia «sistema»
 * el cambio claro/oscuro lo aplica el CSS al instante y los controles con `transition` (p. ej. `.primaria`, 150 ms)
 * pasan por colores intermedios: axe mediría contraste a mitad de camino.
 */
export async function emularEsquema(page: Page, esquema: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: esquema });
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => !(a instanceof CSSTransition) || a.playState !== 'running'),
  );
}
