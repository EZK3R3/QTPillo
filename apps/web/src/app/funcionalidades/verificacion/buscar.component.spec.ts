import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { BuscarComponent } from './buscar.component';
import { CONTEXTO_VERIFICACION, type ContextoVerificacion } from './contexto-verificacion';
import { QrService } from './qr.service';

const CONTEXTO_BACKOFFICE: ContextoVerificacion = {
  base: '/backoffice/verificar',
  salida: { ruta: '/backoffice', etiqueta: 'Ir a la bandeja' },
  incrustado: true,
};

async function montar(qrSoportado = false, contexto?: ContextoVerificacion, leerExpediente = vi.fn()) {
  TestBed.configureTestingModule({
    imports: [BuscarComponent],
    providers: [
      provideRouter([]),
      { provide: QrService, useValue: { soportado: async () => qrSoportado, leerExpediente } },
      ...(contexto ? [{ provide: CONTEXTO_VERIFICACION, useValue: contexto }] : []),
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(BuscarComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  // `soportado()` resuelve después del primer ciclo: una segunda vuelta pinta el botón del lector QR.
  await new Promise((resolver) => setTimeout(resolver, 0));
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  const enviar = async (texto: string) => {
    const campo = porTestid<HTMLInputElement>('input-expediente');
    if (!campo) throw new Error('sin campo');
    campo.value = texto;
    campo.dispatchEvent(new Event('input'));
    raiz.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, raiz, porTestid, enviar, navegar };
}

/** Sangría inicial declarada; jsdom no resuelve `var()`, así que devuelve el token tal cual (o «0px»). */
function sangriaInicial(elemento: Element | null): string {
  if (!elemento) return '0';
  const estilo = getComputedStyle(elemento as HTMLElement);
  return (estilo.paddingInlineStart || estilo.paddingLeft || '').trim();
}

/** `true` si el elemento no tiene sangría (vacío o cero en cualquier unidad). */
function sinSangria(elemento: Element | null): boolean {
  const valor = sangriaInicial(elemento);
  return valor === '' || Number.parseFloat(valor) === 0;
}

describe('BuscarComponent (/verificar)', () => {
  it('explica qué se comprueba y qué no, con el sujeto «esta consulta»', async () => {
    const { porTestid, raiz } = await montar();
    expect(raiz.querySelector('h1')?.textContent).toContain('Verificar un expediente');
    expect(raiz.querySelector('#expediente-formato')?.textContent).toContain('El número aparece en el recibo del reporte');
    expect(raiz.querySelector('#expediente-formato')?.textContent).toContain('También puedes pegar aquí el enlace de verificación');
    expect(porTestid('que-comprueba')?.querySelector('h2')?.textContent).toContain('Qué comprueba esta consulta');
    expect(porTestid('que-no-comprueba')?.querySelector('h2')?.textContent).toContain('Qué no muestra esta consulta');
    expect(porTestid('que-comprueba')?.querySelectorAll('li').length).toBeGreaterThan(0);
    expect(porTestid('que-no-comprueba')?.textContent).toContain('no expone datos personales');
    // Precisión (Engram #7218): quien omite datos personales es la consulta, no el expediente interno.
    expect(raiz.textContent).not.toContain('el expediente no contiene datos personales');
  });

  it('el subtítulo separa las ideas en dos oraciones', async () => {
    const { raiz } = await montar();
    const subtitulo = raiz.querySelector('h1 + p')?.textContent ?? '';
    expect(subtitulo).toContain('Comprueba que la evidencia y el historial de un expediente no se alteraron');
    expect(subtitulo).toContain('No necesitas cuenta ni dar tus datos personales.');
  });

  it('compone la búsqueda en tres niveles con los textos de apoyo indentados respecto de su referente', async () => {
    const { raiz } = await montar(true);
    // Nivel mayor (h1), intermedio (subtítulo y encabezados de alcance) y apoyos subordinados.
    expect(raiz.querySelector('h1')?.textContent).toContain('Verificar un expediente');
    expect(raiz.querySelector('h1 + p')).not.toBeNull();
    const encabezados = raiz.querySelectorAll('.alcance h2');
    expect(encabezados).toHaveLength(2);
    // Los apoyos se indentan; los referentes (título, etiqueta, encabezados) no.
    expect(sangriaInicial(raiz.querySelector('#expediente-formato'))).toContain('var(--qx-space-4)');
    expect(sangriaInicial(raiz.querySelector('.alcance ul'))).toContain('var(--qx-space-4)');
    expect(sinSangria(raiz.querySelector('h1'))).toBe(true);
    expect(sinSangria(raiz.querySelector('label'))).toBe(true);
    expect(sinSangria(encabezados[0])).toBe(true);
  });

  it('la búsqueda conserva lo obligatorio, sin afirmar que el expediente carezca de datos personales', async () => {
    const { porTestid, raiz } = await montar();
    const texto = raiz.textContent ?? '';
    for (const obligatorio of ['recibo', 'código QR', 'Ejemplo:', 'enlace de verificación', 'esta consulta pública']) {
      expect(texto, obligatorio).toContain(obligatorio);
    }
    expect(porTestid('que-comprueba')?.querySelector('h2')?.textContent).toContain('Qué comprueba esta consulta');
    expect(porTestid('que-no-comprueba')?.querySelector('h2')?.textContent).toContain('Qué no muestra esta consulta');
    expect(texto).toContain('no expone datos personales');
    // Precisión (Engram #7218): quien omite datos personales es la consulta, no el expediente interno.
    expect(texto).not.toContain('el expediente no contiene datos personales');
  });

  it('la búsqueda manda y el lector QR queda subordinado tras el formulario', async () => {
    const { porTestid, raiz } = await montar(true);
    const formulario = raiz.querySelector('form.formulario');
    const qr = raiz.querySelector('.qr');
    const alcance = raiz.querySelector('.alcance');
    expect(formulario).not.toBeNull();
    expect(porTestid('btn-verificar')?.getAttribute('type')).toBe('submit');
    expect(porTestid('btn-leer-qr')).not.toBeNull();
    expect(qr).not.toBeNull();
    expect(qr?.contains(porTestid('btn-leer-qr'))).toBe(true);
    // Orden DOM: form.formulario → .qr → .alcance.
    expect((formulario?.compareDocumentPosition(qr as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((qr?.compareDocumentPosition(alcance as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('formato inválido: error anunciado y sin navegar', async () => {
    const { porTestid, enviar, navegar } = await montar();
    await enviar('QTP-26-42');
    expect(porTestid('error-expediente')?.textContent).toContain('QTP-AAAA-NNNNNN');
    expect(porTestid('error-expediente')?.getAttribute('aria-live')).toBe('polite');
    expect(porTestid('input-expediente')?.getAttribute('aria-invalid')).toBe('true');
    expect(navegar).not.toHaveBeenCalled();
  });

  it('número en minúsculas con espacios o enlace pegado: navega al número normalizado', async () => {
    const { enviar, navegar } = await montar();
    await enviar('  qtp-2026-000342 ');
    expect(navegar).toHaveBeenLastCalledWith(['/verificar', 'QTP-2026-000342']);
    await enviar('https://qtpillo.quipux.com/verificar/QTP-2026-000343?x=1');
    expect(navegar).toHaveBeenLastCalledWith(['/verificar', 'QTP-2026-000343']);
  });

  it('el lector QR solo aparece si el navegador lo soporta y nunca hay selector de archivos', async () => {
    const sin = await montar(false);
    expect(sin.porTestid('btn-leer-qr')).toBeNull();
    expect(sin.raiz.querySelector('input[type="file"]')).toBeNull();
    TestBed.resetTestingModule();
    const con = await montar(true);
    expect(con.porTestid('btn-leer-qr')).not.toBeNull();
    expect(con.raiz.querySelector('input[type="file"]')).toBeNull();
  });
});

describe('BuscarComponent dentro del backoffice (CONTEXTO_VERIFICACION)', () => {
  it('buscar lleva a /backoffice/verificar/<número>: no sale del backoffice', async () => {
    const { enviar, navegar } = await montar(false, CONTEXTO_BACKOFFICE);
    await enviar('https://qtpillo.quipux.com/verificar/qtp-2026-000342');
    expect(navegar).toHaveBeenLastCalledWith(['/backoffice/verificar', 'QTP-2026-000342']);
  });

  it('el número leído del QR (enlace público) también se abre en el backoffice', async () => {
    const leer = vi.fn(async () => 'QTP-2026-000344');
    const { fixture, porTestid, navegar } = await montar(true, CONTEXTO_BACKOFFICE, leer);
    porTestid('btn-leer-qr')?.click();
    for (let i = 0; i < 5 && !navegar.mock.calls.length; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolver) => setTimeout(resolver, 0));
    }
    expect(leer).toHaveBeenCalledTimes(1);
    expect(navegar).toHaveBeenLastCalledWith(['/backoffice/verificar', 'QTP-2026-000344']);
  });
});
