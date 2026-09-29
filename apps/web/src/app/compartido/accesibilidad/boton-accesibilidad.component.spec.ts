import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { BotonAccesibilidadComponent } from './boton-accesibilidad.component';
import { PanelAccesibilidadService } from './panel-accesibilidad.service';
import { REGISTRO_LECTOR } from './registro-lector';

describe('BotonAccesibilidadComponent (contrato I5)', () => {
  it('es un botón con nombre, abre el diálogo con su propio elemento como origen y refleja aria-expanded', () => {
    const abierto = signal(false);
    const abrir = vi.fn(() => abierto.set(true));
    TestBed.configureTestingModule({
      imports: [BotonAccesibilidadComponent],
      providers: [{ provide: PanelAccesibilidadService, useValue: { abierto, abrir, cerrar: vi.fn() } }],
    });
    const fixture = TestBed.createComponent(BotonAccesibilidadComponent);
    fixture.detectChanges();
    const boton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="btn-accesibilidad"]')!;

    expect(boton.getAttribute('aria-label')).toBe('Ajustes de accesibilidad');
    expect(boton.getAttribute('aria-haspopup')).toBe('dialog');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');

    boton.click();
    fixture.detectChanges();
    expect(abrir).toHaveBeenCalledWith(boton);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
  });

  it('al crearse activa los atajos de la lectura en voz alta (Alt+Mayús+D detiene)', () => {
    const detener = vi.fn();
    const lector = { estado: signal('leyendo'), modo: signal('pagina'), leerSeleccionOPagina: vi.fn(), pausar: vi.fn(), continuar: vi.fn(), detener };
    TestBed.configureTestingModule({
      imports: [BotonAccesibilidadComponent],
      providers: [
        { provide: PanelAccesibilidadService, useValue: { abierto: signal(false), abrir: vi.fn(), cerrar: vi.fn() } },
        { provide: REGISTRO_LECTOR, useValue: { lector } },
      ],
    });
    const atajo = () =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    atajo();
    expect(detener).not.toHaveBeenCalled();
    TestBed.createComponent(BotonAccesibilidadComponent).detectChanges();
    atajo();
    expect(detener).toHaveBeenCalledTimes(1);
  });
});
