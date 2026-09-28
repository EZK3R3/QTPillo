import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { BotonAccesibilidadComponent } from './boton-accesibilidad.component';
import { PanelAccesibilidadService } from './panel-accesibilidad.service';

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
});
