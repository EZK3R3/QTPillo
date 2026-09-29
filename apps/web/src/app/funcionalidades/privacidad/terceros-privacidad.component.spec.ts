import { TestBed } from '@angular/core/testing';

import { CAPTCHA_ACTIVO, TercerosPrivacidadComponent } from './terceros-privacidad.component';

describe('TercerosPrivacidadComponent («Quién más recibe datos»)', () => {
  async function montar(captchaActivo: boolean) {
    TestBed.configureTestingModule({ imports: [TercerosPrivacidadComponent], providers: [{ provide: CAPTCHA_ACTIVO, useValue: captchaActivo }] });
    const fixture = TestBed.createComponent(TercerosPrivacidadComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const ids = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-testid^="tercero-"]')].map((n) => n.dataset['testid']);

  it('sin CAPTCHA: Quipux, Supabase, Hostinger, Resend, la IA de Quipux, Open-Meteo y Overpass; sin Google Fonts', async () => {
    const el = await montar(false);
    expect(ids(el)).toEqual([
      'tercero-quipux',
      'tercero-supabase',
      'tercero-hostinger',
      'tercero-resend',
      'tercero-ia-quipux',
      'tercero-open-meteo',
      'tercero-overpass',
    ]);
    expect(el.querySelector('[data-testid="tercero-supabase"]')?.textContent).toContain('us-east-2');
    expect(el.querySelector('[data-testid="privacidad-sin-terceros"]')?.textContent).toContain('no usamos Google Fonts');
  });

  it('Resend: para qué, qué recibe y dónde, con el remitente propio y sin seguimiento (E13.3)', async () => {
    const el = await montar(false);
    const resend = el.querySelector('[data-testid="tercero-resend"]')!;
    expect(resend.querySelector('h3')?.textContent).toBe('Resend');
    const valores = [...resend.querySelectorAll('dd')].map((dd) => dd.textContent ?? '');
    expect(valores).toHaveLength(3);
    expect(valores[0]).toContain('no-reply@qtpillo.com');
    expect(valores[0]).toContain('no se registra si los abres ni si haces clic');
    expect(valores[1]).toBe('Tu correo y el contenido de cada correo de tu cuenta.');
    expect(valores[2]).toContain('Estados Unidos (región us-east-1)');
    expect(el.querySelector('[data-testid="tercero-supabase"]')?.textContent).not.toContain('envía los correos');
  });

  it('con CAPTCHA activo aparece Cloudflare Turnstile', async () => {
    const el = await montar(true);
    expect(ids(el).at(-1)).toBe('tercero-turnstile');
    expect(el.querySelector('[data-testid="tercero-turnstile"] h3')?.textContent).toBe('Cloudflare Turnstile');
  });
});
