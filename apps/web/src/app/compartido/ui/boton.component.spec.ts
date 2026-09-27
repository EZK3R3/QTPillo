import { TestBed } from '@angular/core/testing';

import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from './boton.component';

/**
 * §14 / CA-afordancia-botones-bloqueados — `qx-boton` con `motivo`: el envoltorio explica el bloqueo
 * por campos obligatorios en hover/focus/tap y lo ata al botón con `aria-describedby`; sin motivo
 * (o con el botón habilitado u ocupado) no muestra nada y el comportamiento no cambia.
 *
 * El mensaje vive dentro del envoltorio (contrato intacto): se pinta `position: fixed` al revelarse,
 * pero su nodo y sus `data-testid` derivados existen con el motivo, sin necesidad de hover.
 */

interface OpcionesMontaje {
  readonly testid?: string;
  readonly motivo?: string | null;
  readonly deshabilitado?: boolean;
  readonly ocupado?: boolean;
  readonly presionado?: boolean | null;
  readonly atajo?: string | null;
}

async function montar(opciones: OpcionesMontaje = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({});
  const fixture = TestBed.createComponent(BotonComponent);
  if (opciones.testid !== undefined) fixture.componentRef.setInput('testid', opciones.testid);
  fixture.componentRef.setInput('motivo', opciones.motivo ?? null);
  fixture.componentRef.setInput('deshabilitado', opciones.deshabilitado ?? false);
  fixture.componentRef.setInput('ocupado', opciones.ocupado ?? false);
  if (opciones.presionado !== undefined) fixture.componentRef.setInput('presionado', opciones.presionado);
  if (opciones.atajo !== undefined) fixture.componentRef.setInput('atajo', opciones.atajo);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, raiz, porTestid, refrescar };
}

describe('qx-boton con motivo', () => {
  it('con motivo y bloqueado muestra el mensaje atado al botón con aria-describedby', async () => {
    const { porTestid } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });

    const mensaje = porTestid<HTMLElement>('demo-motivo');
    const boton = porTestid<HTMLButtonElement>('demo');
    const envoltorio = porTestid<HTMLElement>('demo-envoltorio');

    expect(mensaje?.textContent).toBe('Faltan campos obligatorios');
    expect(mensaje?.getAttribute('role')).toBe('tooltip');
    expect(boton?.disabled).toBe(true);
    expect(boton?.getAttribute('aria-describedby')).toBe(mensaje?.id);
    expect(envoltorio?.getAttribute('tabindex')).toBe('0');
    expect(envoltorio?.classList.contains('con-motivo')).toBe(true);
  });

  it('sin motivo no hay mensaje, ni tabindex, ni con-motivo, ni aria-describedby', async () => {
    const { porTestid } = await montar({ testid: 'demo', deshabilitado: true });

    expect(porTestid('demo-motivo')).toBeNull();
    expect(porTestid<HTMLElement>('demo-envoltorio')?.getAttribute('tabindex')).toBeNull();
    expect(porTestid<HTMLElement>('demo-envoltorio')?.classList.contains('con-motivo')).toBe(false);
    expect(porTestid<HTMLButtonElement>('demo')?.getAttribute('aria-describedby')).toBeNull();
  });

  it('con el botón habilitado el motivo no produce mensaje', async () => {
    const { porTestid } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: false });

    expect(porTestid<HTMLButtonElement>('demo')?.disabled).toBe(false);
    expect(porTestid('demo-motivo')).toBeNull();
    expect(porTestid<HTMLElement>('demo-envoltorio')?.classList.contains('con-motivo')).toBe(false);
  });

  it('con el botón ocupado el motivo no produce mensaje', async () => {
    const { porTestid } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true, ocupado: true });

    expect(porTestid<HTMLButtonElement>('demo')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('demo')?.getAttribute('aria-busy')).toBe('true');
    expect(porTestid('demo-motivo')).toBeNull();
    expect(porTestid<HTMLElement>('demo-envoltorio')?.classList.contains('con-motivo')).toBe(false);
  });

  it('un motivo en blanco no produce mensaje', async () => {
    const { porTestid } = await montar({ testid: 'demo', motivo: '   ', deshabilitado: true });

    expect(porTestid('demo-motivo')).toBeNull();
    expect(porTestid<HTMLElement>('demo-envoltorio')?.getAttribute('tabindex')).toBeNull();
  });

  it('el tap alterna el revelado del mensaje', async () => {
    const { porTestid, refrescar } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });

    const envoltorio = () => porTestid<HTMLElement>('demo-envoltorio');
    expect(envoltorio()?.classList.contains('tocado')).toBe(false);

    envoltorio()?.click();
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(true);

    envoltorio()?.click();
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(false);
  });

  it('el tap se limpia al salir el puntero y al perder el foco (el mensaje deja de estar visible)', async () => {
    const { porTestid, refrescar } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });

    const envoltorio = () => porTestid<HTMLElement>('demo-envoltorio');
    const visible = () => porTestid<HTMLElement>('demo-motivo')?.classList.contains('visible') ?? false;

    // Tras un click el mensaje se revela; sacar el mouse lo apaga.
    envoltorio()?.click();
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(true);
    expect(visible()).toBe(true);
    envoltorio()?.dispatchEvent(new Event('pointerleave'));
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(false);
    expect(visible()).toBe(false);

    // Al perder el foco también se limpia.
    envoltorio()?.click();
    await refrescar();
    expect(visible()).toBe(true);
    envoltorio()?.dispatchEvent(new Event('focusout'));
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(false);
    expect(visible()).toBe(false);
  });

  it('en táctil el primer tap revela, el pointerleave del dedo no apaga y el segundo tap cierra', async () => {
    const { porTestid, refrescar } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });

    const envoltorio = () => porTestid<HTMLElement>('demo-envoltorio');
    const visible = () => porTestid<HTMLElement>('demo-motivo')?.classList.contains('visible') ?? false;
    const leaveTactil = () => {
      const evento = new Event('pointerleave') as Event & { pointerType: string };
      evento.pointerType = 'touch';
      return evento;
    };

    envoltorio()?.dispatchEvent(leaveTactil());
    envoltorio()?.click();
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(true);
    expect(visible()).toBe(true);

    // El pointerleave que sigue a levantar el dedo no apaga el primer tap.
    envoltorio()?.dispatchEvent(leaveTactil());
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(true);
    expect(visible()).toBe(true);

    // El segundo tap lo cierra.
    envoltorio()?.click();
    await refrescar();
    expect(envoltorio()?.classList.contains('tocado')).toBe(false);
    expect(visible()).toBe(false);
  });

  it('sin mensaje el tap nunca marca tocado', async () => {
    const { porTestid, refrescar } = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: false });

    porTestid<HTMLElement>('demo-envoltorio')?.click();
    await refrescar();

    expect(porTestid<HTMLElement>('demo-envoltorio')?.classList.contains('tocado')).toBe(false);
  });

  it('los ids de mensaje son únicos entre instancias', async () => {
    const primera = await montar({ testid: 'uno', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });
    const idPrimera = primera.porTestid<HTMLElement>('uno-motivo')?.id;
    const segunda = await montar({ testid: 'dos', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });
    const idSegunda = segunda.porTestid<HTMLElement>('dos-motivo')?.id;

    expect(idPrimera).toBeTruthy();
    expect(idSegunda).toBeTruthy();
    expect(idPrimera).not.toBe(idSegunda);
  });

  it('los testids derivados -motivo y -envoltorio solo existen con testid', async () => {
    const conTestid = await montar({ testid: 'demo', motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });
    expect(conTestid.porTestid('demo-motivo')).not.toBeNull();
    expect(conTestid.porTestid('demo-envoltorio')).not.toBeNull();

    const sinTestid = await montar({ motivo: MENSAJE_FALTAN_OBLIGATORIOS, deshabilitado: true });
    expect(sinTestid.raiz.querySelector('[data-testid$="-motivo"]')).toBeNull();
    expect(sinTestid.raiz.querySelector('[data-testid$="-envoltorio"]')).toBeNull();
    expect(sinTestid.raiz.querySelector('[role="tooltip"]')?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
  });
});

describe('qx-boton con semántica opcional de acción', () => {
  it('con presionado y atajo declara aria-pressed y aria-keyshortcuts', async () => {
    const { porTestid } = await montar({ testid: 'demo', presionado: true, atajo: 'a' });

    const boton = porTestid<HTMLButtonElement>('demo');
    expect(boton?.getAttribute('aria-pressed')).toBe('true');
    expect(boton?.getAttribute('aria-keyshortcuts')).toBe('a');
    expect(boton?.classList.contains('pulsado')).toBe(true);
  });

  it('aria-pressed en false sigue emitiéndose para el control no seleccionado', async () => {
    const { porTestid } = await montar({ testid: 'demo', presionado: false });

    const boton = porTestid<HTMLButtonElement>('demo');
    expect(boton?.getAttribute('aria-pressed')).toBe('false');
    expect(boton?.classList.contains('pulsado')).toBe(false);
  });

  it('sin presionado ni atajo no emite aria-pressed ni aria-keyshortcuts', async () => {
    const { porTestid } = await montar({ testid: 'demo' });

    const boton = porTestid<HTMLButtonElement>('demo');
    expect(boton?.hasAttribute('aria-pressed')).toBe(false);
    expect(boton?.hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  it('un botón bloqueado con motivo conserva disabled, aria-describedby, wrapper enfocable y su acción', async () => {
    const { porTestid } = await montar({
      testid: 'demo',
      motivo: MENSAJE_FALTAN_OBLIGATORIOS,
      deshabilitado: true,
      presionado: false,
      atajo: 'r',
    });

    const boton = porTestid<HTMLButtonElement>('demo');
    const mensaje = porTestid<HTMLElement>('demo-motivo');
    expect(boton?.disabled).toBe(true);
    expect(boton?.getAttribute('aria-describedby')).toBe(mensaje?.id);
    expect(porTestid<HTMLElement>('demo-envoltorio')?.getAttribute('tabindex')).toBe('0');
    expect(boton?.getAttribute('aria-pressed')).toBe('false');
    expect(boton?.getAttribute('aria-keyshortcuts')).toBe('r');
  });
});
