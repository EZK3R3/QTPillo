import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { MENSAJE_CODIGO_FORMATO, MENSAJE_CODIGO_INVALIDO, TEXTO_ENLACE_O_CODIGO } from './cuenta.logica';
import { FormCodigoComponent } from './form-codigo.component';

/**
 * DA-18 / DA-76 — código de 6 dígitos: formato sin Auth, verifyOtp por SesionService con el tipo, errores de
 * `traducirErrorVerificacion` (vencido, usado o inexistente → el mismo ACC-CODIGO), CAPTCHA `verificar` y foco.
 */

const CODIGO_VALIDO = '654321';

function puertoActivo(): PuertoCaptcha {
  return { activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() };
}

async function montar(opciones: { tipo?: 'email' | 'email_change'; bloqueado?: boolean; enfocar?: boolean; puerto?: PuertoCaptcha } = {}) {
  const verificarCodigo = vi.fn(async (_correo: string, codigo: string) => {
    if (codigo !== CODIGO_VALIDO) throw { message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' };
  });
  TestBed.configureTestingModule({
    imports: [FormCodigoComponent],
    providers: [{ provide: SesionService, useValue: { verificarCodigo } }, ...(opciones.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: opciones.puerto }] : [])],
  });
  const fixture = TestBed.createComponent(FormCodigoComponent);
  fixture.componentRef.setInput('correo', 'persona@example.com');
  if (opciones.tipo) fixture.componentRef.setInput('tipo', opciones.tipo);
  if (opciones.bloqueado !== undefined) fixture.componentRef.setInput('bloqueado', opciones.bloqueado);
  if (opciones.enfocar !== undefined) fixture.componentRef.setInput('enfocarAlAparecer', opciones.enfocar);
  const verificado = vi.fn();
  fixture.componentInstance.verificado.subscribe(verificado);
  // Vacía la cola de microtareas (token del CAPTCHA + Auth simulado) antes de pintar.
  const refrescar = async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const enviar = async (codigo: string) => {
    const campo = porTestid('input-codigo-cuenta') as HTMLInputElement;
    campo.value = codigo;
    campo.dispatchEvent(new Event('input'));
    raiz.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    await refrescar();
  };
  return { fixture, raiz, porTestid, enviar, verificarCodigo, verificado, refrescar };
}

describe('qx-form-codigo', () => {
  it('muestra la ayuda «enlace o código», toma el foco y declara el tipo email por defecto', async () => {
    const { porTestid } = await montar();
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email');
    expect(porTestid('form-codigo-cuenta')?.textContent).toContain(TEXTO_ENLACE_O_CODIGO);
    expect(document.activeElement).toBe(porTestid('input-codigo-cuenta'));
    expect((porTestid('input-codigo-cuenta') as HTMLInputElement).autocomplete).toBe('one-time-code');
  });

  it('con enfocarAlAparecer = false no toma el foco (la página enfoca el encabezado de su paso)', async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const { porTestid } = await montar({ enfocar: false });
    expect(document.activeElement).not.toBe(porTestid('input-codigo-cuenta'));
  });

  it('un código con formato incorrecto no llama a Auth, lo explica (ACC-CODIGO-FORMATO) y marca el campo', async () => {
    const { porTestid, enviar, verificarCodigo } = await montar();
    await enviar('12ab');
    expect(verificarCodigo).not.toHaveBeenCalled();
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain(MENSAJE_CODIGO_FORMATO);
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain('ACC-CODIGO-FORMATO');
    const campo = porTestid('input-codigo-cuenta') as HTMLInputElement;
    expect(campo.getAttribute('aria-invalid')).toBe('true');
    expect(campo.getAttribute('aria-describedby')).toBe('error-codigo-cuenta');
    expect(document.activeElement).toBe(campo);
  });

  it('un código inválido o vencido da el mensaje neutro ACC-CODIGO y conserva el formulario', async () => {
    const { porTestid, enviar, verificarCodigo, verificado } = await montar();
    await enviar('000000');
    expect(verificarCodigo).toHaveBeenCalledWith('persona@example.com', '000000', 'email', null);
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain(MENSAJE_CODIGO_INVALIDO);
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain('(ACC-CODIGO)');
    expect(porTestid('error-codigo-cuenta')?.textContent).not.toMatch(/existe|registrad|expired/i);
    expect(verificado).not.toHaveBeenCalled();
    expect(porTestid('form-codigo-cuenta')).not.toBeNull();
  });

  it('límite (429) y red se dicen con su código; nunca el texto de Auth', async () => {
    const { porTestid, enviar, verificarCodigo } = await montar();
    verificarCodigo.mockRejectedValueOnce({ name: 'AuthApiError', message: 'Request rate limit reached', status: 429, code: 'over_request_rate_limit' });
    await enviar('123456');
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain('ACC-LIMITE');
    expect(porTestid('error-codigo-cuenta')?.textContent).not.toContain('Request rate limit');
    verificarCodigo.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await enviar('123456');
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain('ACC-RED');
  });

  it('un código válido (tolerando espacios) verifica con el tipo indicado y emite verificado', async () => {
    const { enviar, verificarCodigo, verificado, porTestid } = await montar({ tipo: 'email_change' });
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email_change');
    await enviar('654 321');
    expect(verificarCodigo).toHaveBeenCalledWith('persona@example.com', CODIGO_VALIDO, 'email_change', null);
    expect(verificado).toHaveBeenCalledTimes(1);
    expect(porTestid('error-codigo-cuenta')?.textContent?.trim()).toBe('');
  });

  it('bloqueado: el botón y el campo quedan deshabilitados y el envío no llama a Auth', async () => {
    const { porTestid, enviar, verificarCodigo } = await montar({ bloqueado: true });
    expect((porTestid('btn-verificar-codigo') as HTMLButtonElement).disabled).toBe(true);
    expect((porTestid('input-codigo-cuenta') as HTMLInputElement).disabled).toBe(true);
    await enviar(CODIGO_VALIDO);
    expect(verificarCodigo).not.toHaveBeenCalled();
  });

  it('con el CAPTCHA activo pide el token «verificar» y lo pasa a verifyOtp (E8.2)', async () => {
    const puerto = puertoActivo();
    const { enviar, verificarCodigo, porTestid } = await montar({ puerto });
    expect(porTestid('captcha')?.getAttribute('data-activo')).toBe('true');
    await enviar(CODIGO_VALIDO);
    expect(puerto.obtenerToken).toHaveBeenCalledWith('verificar', porTestid('captcha'));
    expect(verificarCodigo).toHaveBeenCalledWith('persona@example.com', CODIGO_VALIDO, 'email', 'token-verificar');
  });

  it('si el CAPTCHA falla muestra su mensaje CAP-* sin llamar a Auth', async () => {
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async () => Promise.reject({ codigo: 'CAP-FALLO', mensaje: 'x' })), reiniciar: vi.fn() };
    const { enviar, verificarCodigo, porTestid } = await montar({ puerto });
    await enviar(CODIGO_VALIDO);
    expect(verificarCodigo).not.toHaveBeenCalled();
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain('CAP-FALLO');
  });

  it('si el padre retira el formulario mientras Auth responde, no emite sobre el OutputRef destruido (sin NG0953, E7.2)', async () => {
    const { fixture, raiz, porTestid, verificarCodigo, verificado, refrescar } = await montar();
    let terminarAuth!: () => void;
    // Como SesionService.verificarCodigo real: la sesión cambia y la promesa sigue viva mientras se relee el rol por red.
    verificarCodigo.mockImplementationOnce(() => new Promise<void>((resolver) => (terminarAuth = resolver)));
    const avisos = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const campo = porTestid('input-codigo-cuenta') as HTMLInputElement;
      campo.value = CODIGO_VALIDO;
      campo.dispatchEvent(new Event('input'));
      raiz.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await refrescar();
      expect(verificarCodigo).toHaveBeenCalledTimes(1);

      fixture.destroy();
      terminarAuth();
      await new Promise<void>((resolver) => setTimeout(resolver, 0));

      expect(verificado).not.toHaveBeenCalled();
      expect(avisos.mock.calls.flat().filter((a) => /NG0953|destroyed/i.test(String(a)))).toEqual([]);
    } finally {
      avisos.mockRestore();
    }
  });
});
